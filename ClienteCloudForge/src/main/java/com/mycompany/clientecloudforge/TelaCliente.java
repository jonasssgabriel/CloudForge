package com.mycompany.clientecloudforge;

import com.mycompany.cloudforge.CloudForgeServiceGrpc;
import com.mycompany.cloudforge.Estado;
import com.mycompany.cloudforge.HistoricoGlobal;
import com.mycompany.cloudforge.HistoricoServiceGrpc;
import com.mycompany.cloudforge.Instancia;
import com.mycompany.cloudforge.NomesServiceGrpc;
import com.mycompany.cloudforge.RegistroGlobal;
import com.mycompany.cloudforge.TarefaRequest;
import com.mycompany.cloudforge.TarefaResponse;
import com.mycompany.cloudforge.TipoTarefa;
import com.mycompany.cloudforge.Vazio;
import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.StatusRuntimeException;
import io.grpc.health.v1.HealthCheckRequest;
import io.grpc.health.v1.HealthCheckResponse;
import io.grpc.health.v1.HealthGrpc;
import java.awt.Color;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import javax.swing.JLabel;
import javax.swing.SwingUtilities;
import javax.swing.text.BadLocationException;
import javax.swing.text.Document;
import javax.swing.text.SimpleAttributeSet;
import javax.swing.text.StyleConstants;

public class TelaCliente extends javax.swing.JFrame {

    // prazo (deadline) que o cliente dá para o servidor responder
    private static final long PRAZO_SEGUNDOS = 3;
    // prazo do Health Check, menor que o da tarefa
    private static final long PRAZO_HEALTH_SEGUNDOS = 2;

    // cores do registro e dos painéis
    private static final Color VERDE = new Color(31, 122, 67);
    private static final Color AMARELO = new Color(154, 98, 18);
    private static final Color VERMELHO = new Color(176, 38, 30);
    private static final Color CINZA = new Color(92, 105, 98);
    private static final Color AZUL = new Color(79, 95, 214);

    // único endereço fixo do cliente: o do serviço de nomes
    private final ManagedChannel canalNomes = ManagedChannelBuilder
            .forAddress("localhost", 50050)
            .usePlaintext()
            .build();

    // tudo o que o cliente usa de um servidor, criado uma única vez em atualizarLista
    private record Servidor(Instancia inst, ManagedChannel canal,
            CloudForgeServiceGrpc.CloudForgeServiceBlockingStub stub,
            HealthGrpc.HealthBlockingStub health) {
    }

    // volatile: toda thread enxerga a lista mais nova. A lista é imutável e trocada de uma vez só
    private volatile List<Servidor> servidores = List.of();

    // bônus: serviço de histórico global (null se não estiver no serviço de nomes)
    private ManagedChannel canalHistorico;
    private volatile HistoricoServiceGrpc.HistoricoServiceBlockingStub historico;

    // posição do rodízio: compartilhada pelas threads de envio
    private int indice = 0;

    // os dois painéis de servidor da tela, na ordem da lista
    private JLabel[] nomes, saudes, totais, ultimas;

    /**
     * Creates new form TelaCliente
     */
    public TelaCliente() {
        initComponents();
        nomes = new JLabel[] {lblNome1, lblNome2};
        saudes = new JLabel[] {lblSaude1, lblSaude2};
        totais = new JLabel[] {lblTotal1, lblTotal2};
        ultimas = new JLabel[] {lblUltima1, lblUltima2};
        setLocationRelativeTo(null);   // abre no centro da tela
        atualizarLista();

        // uma thread só para os painéis: não participa do rodízio, só mostra o que está acontecendo
        Thread paineis = new Thread(this::atualizarPaineisSempre);
        paineis.setDaemon(true);   // termina junto com a tela
        paineis.start();
    }

    // consulta o serviço de nomes e cria um canal e os stubs de cada servidor
    private void atualizarLista() {
        List<Instancia> lista;
        try {
            lista = NomesServiceGrpc.newBlockingStub(canalNomes)
                    .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                    .listar(Vazio.getDefaultInstance())
                    .getInstanciasList();
        } catch (StatusRuntimeException e) {
            log(mensagemDeErro("serviço de nomes", e), VERMELHO);
            return;
        }

        // monta a lista nova separada, sem mexer na que as threads estão usando
        List<Servidor> nova = new ArrayList<>();
        ManagedChannel novoCanalHistorico = null;
        HistoricoServiceGrpc.HistoricoServiceBlockingStub novoHistorico = null;
        for (Instancia inst : lista) {
            ManagedChannel canal = ManagedChannelBuilder
                    .forAddress(inst.getHost(), inst.getPorta())
                    .usePlaintext()
                    .build();
            if (inst.getId().equals("historico")) {
                novoCanalHistorico = canal;
                novoHistorico = HistoricoServiceGrpc.newBlockingStub(canal);
            } else {
                nova.add(new Servidor(inst, canal,
                        CloudForgeServiceGrpc.newBlockingStub(canal),
                        HealthGrpc.newBlockingStub(canal)));
            }
        }

        // troca de uma vez: quem já pegou a lista antiga continua usando a antiga
        List<Servidor> antiga = servidores;
        servidores = List.copyOf(nova);
        for (Servidor s : antiga) {
            s.canal().shutdown();   // shutdown deixa terminar as chamadas em andamento
        }
        if (canalHistorico != null) {
            canalHistorico.shutdown();
        }
        canalHistorico = novoCanalHistorico;
        historico = novoHistorico;

        log("Serviço de nomes informou " + nova.size() + " servidor(es)"
                + (novoHistorico != null ? " e o serviço de histórico." : "."), AZUL);
    }

    private TipoTarefa tipoEscolhido() {
        return TipoTarefa.valueOf((String) cbxTipo.getSelectedItem());
    }

    // região crítica curta: só o avanço do índice, sem chamada de rede
    private synchronized int avancarIndice(int tamanho) {
        int atual = indice % tamanho;     // % protege quando a lista diminui
        indice = (atual + 1) % tamanho;   // índice circular: 0, 1, 0, 1, ...
        return atual;
    }

    // Round Robin com Health Check. Sem synchronized: o Health.Check (rede) fica fora do bloqueio
    private Servidor escolherServidor() {
        List<Servidor> atual = servidores;   // pega a lista uma vez e usa só ela
        if (atual.isEmpty()) {
            return null;
        }
        // cada envio avança o rodízio uma vez só; a partir dali testa cada servidor uma vez
        // (com várias threads juntas, avançar a cada tentativa podia testar o mesmo servidor duas vezes)
        int inicio = avancarIndice(atual.size());
        for (int tentativa = 0; tentativa < atual.size(); tentativa++) {
            Servidor s = atual.get((inicio + tentativa) % atual.size());
            try {
                HealthCheckResponse r = s.health()
                        .withDeadlineAfter(PRAZO_HEALTH_SEGUNDOS, TimeUnit.SECONDS)
                        .check(HealthCheckRequest.newBuilder().setService("").build());
                if (r.getStatus() == HealthCheckResponse.ServingStatus.SERVING) {
                    return s;   // saudável: envia a requisição para este
                }
                log("Pulou " + s.inst().getId() + ": " + r.getStatus(), AMARELO);
            } catch (StatusRuntimeException e) {
                // fora do ar ou deadline estourado: tenta o próximo
                log("Pulou " + s.inst().getId() + ": " + e.getStatus().getCode(), AMARELO);
            }
        }
        return null;   // testou todos e nenhum está saudável
    }

    // escolhe o servidor pelo rodízio, chama com deadline e trata a falha
    private void enviarTarefa(TipoTarefa tipo, String entrada) {
        Servidor s = escolherServidor();
        if (s == null) {
            log("Nenhum servidor disponível: todos fora do ar ou NOT_SERVING.", VERMELHO);
            return;
        }
        TarefaRequest pedido = TarefaRequest.newBuilder()
                .setTipo(tipo)
                .setEntrada(entrada)
                .build();
        try {
            TarefaResponse r = s.stub()
                    .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                    .executarTarefa(pedido);
            String global = r.getNumeroGlobal() > 0 ? "  |  global #" + r.getNumeroGlobal() : "";
            log("Respondeu " + r.getInstancia() + "  |  tarefa #" + r.getIdTarefa() + global
                    + "  |  " + r.getResultado(), VERDE);
        } catch (StatusRuntimeException e) {
            // o erro é mostrado e o cliente continua funcionando
            log(mensagemDeErro(s.inst().getId(), e), VERMELHO);
        }
    }

    // pergunta o estado de cada servidor da lista
    private void verEstado() {
        for (Servidor s : servidores) {
            try {
                Estado estado = s.stub()
                        .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                        .obterEstado(Vazio.getDefaultInstance());
                log("Estado de " + estado.getInstancia() + ": total processado = " + estado.getTotalProcessado(), AZUL);
                for (String linha : estado.getHistoricoList()) {
                    log("      " + linha, AZUL);
                }
            } catch (StatusRuntimeException e) {
                log(mensagemDeErro(s.inst().getId(), e), VERMELHO);
            }
        }
    }

    // bônus: lista o histórico com as tarefas de todas as instâncias
    private void verHistoricoGlobal() {
        HistoricoServiceGrpc.HistoricoServiceBlockingStub stub = historico;
        if (stub == null) {
            log("Serviço de histórico não encontrado. Ligue o ServicoHistorico e clique em Atualizar lista.", VERMELHO);
            return;
        }
        try {
            HistoricoGlobal h = stub
                    .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                    .listar(Vazio.getDefaultInstance());
            log("Histórico global: total = " + h.getTotal() + " (últimos 10)", AZUL);
            for (RegistroGlobal reg : h.getRegistrosList()) {
                log("      global #" + reg.getNumeroGlobal() + "  " + reg.getInstancia()
                        + " tarefa #" + reg.getIdTarefa() + "  " + reg.getDescricao(), AZUL);
            }
        } catch (StatusRuntimeException e) {
            log(mensagemDeErro("serviço de histórico", e), VERMELHO);
        }
    }

    // a cada 2 segundos, atualiza os painéis do topo
    private void atualizarPaineisSempre() {
        while (true) {
            atualizarPaineis();
            try {
                Thread.sleep(2000);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    // pergunta a saúde e o estado de cada servidor, e o total do histórico global
    private void atualizarPaineis() {
        List<Servidor> atual = servidores;
        for (int i = 0; i < 2; i++) {
            if (i >= atual.size()) {
                mostrarPainel(i, "Servidor " + (i + 1), "aguardando servidor", " ", " ", CINZA);
                continue;
            }
            Servidor s = atual.get(i);
            String nome = s.inst().getId() + "   " + s.inst().getHost() + ":" + s.inst().getPorta();
            String saude;
            Color cor;
            try {
                HealthCheckResponse r = s.health()
                        .withDeadlineAfter(1, TimeUnit.SECONDS)
                        .check(HealthCheckRequest.newBuilder().setService("").build());
                saude = r.getStatus().toString();
                cor = r.getStatus() == HealthCheckResponse.ServingStatus.SERVING ? VERDE : AMARELO;
            } catch (StatusRuntimeException e) {
                saude = "FORA DO AR";
                cor = VERMELHO;
            }
            String total = " ";
            String ultima = " ";
            try {
                Estado estado = s.stub()
                        .withDeadlineAfter(1, TimeUnit.SECONDS)
                        .obterEstado(Vazio.getDefaultInstance());
                total = "tarefas processadas: " + estado.getTotalProcessado();
                int qtd = estado.getHistoricoCount();
                ultima = "última: " + (qtd > 0 ? estado.getHistorico(qtd - 1) : "nenhuma");
            } catch (StatusRuntimeException e) {
                // fora do ar: o painel mostra só a saúde
            }
            mostrarPainel(i, nome, saude, total, ultima, cor);
        }

        // painel do histórico global
        HistoricoServiceGrpc.HistoricoServiceBlockingStub stub = historico;
        String saude = "NÃO ENCONTRADO";
        Color cor = CINZA;
        String total = " ";
        String ultima = " ";
        if (stub != null) {
            try {
                HistoricoGlobal h = stub
                        .withDeadlineAfter(1, TimeUnit.SECONDS)
                        .listar(Vazio.getDefaultInstance());
                saude = "NO AR";
                cor = VERDE;
                total = "tarefas no global: " + h.getTotal();
                int qtd = h.getRegistrosCount();
                if (qtd > 0) {
                    RegistroGlobal reg = h.getRegistros(qtd - 1);
                    ultima = "última: global #" + reg.getNumeroGlobal() + " (" + reg.getInstancia() + ")";
                }
            } catch (StatusRuntimeException e) {
                saude = "FORA DO AR";
                cor = VERMELHO;
            }
        }
        String saudeGlobal = saude;
        Color corGlobal = cor;
        String totalGlobal = total;
        String ultimaGlobal = ultima;
        SwingUtilities.invokeLater(() -> {
            lblSaudeGlobal.setText("● " + saudeGlobal);
            lblSaudeGlobal.setForeground(corGlobal);
            lblTotalGlobal.setText(totalGlobal);
            lblUltimaGlobal.setText(ultimaGlobal);
        });
    }

    // escreve no painel i (invokeLater: só a thread do Swing mexe na tela)
    private void mostrarPainel(int i, String nome, String saude, String total, String ultima, Color cor) {
        SwingUtilities.invokeLater(() -> {
            nomes[i].setText(nome);
            saudes[i].setText("● " + saude);
            saudes[i].setForeground(cor);
            totais[i].setText(total);
            ultimas[i].setText(ultima);
        });
    }

    // cada código de erro do gRPC vira uma mensagem explicando o que houve
    private String mensagemDeErro(String quem, StatusRuntimeException e) {
        String explicacao;
        switch (e.getStatus().getCode()) {
            case DEADLINE_EXCEEDED:
                explicacao = "demorou mais que o prazo de " + PRAZO_SEGUNDOS + "s";
                break;
            case UNAVAILABLE:
                explicacao = "está fora do ar";
                break;
            case INVALID_ARGUMENT:
                explicacao = e.getStatus().getDescription();
                break;
            default:
                explicacao = "falha inesperada";
        }
        return "FALHA em " + quem + ": " + e.getStatus().getCode() + " - " + explicacao;
    }

    // escreve uma linha colorida no registro (invokeLater: pode ser chamado de qualquer thread)
    private void log(String texto, Color cor) {
        SwingUtilities.invokeLater(() -> {
            SimpleAttributeSet estilo = new SimpleAttributeSet();
            StyleConstants.setForeground(estilo, cor);
            Document doc = tpRegistro.getDocument();
            try {
                doc.insertString(doc.getLength(), texto + "\n", estilo);
            } catch (BadLocationException e) {
                // não acontece: sempre escreve no fim do texto
            }
            tpRegistro.setCaretPosition(doc.getLength());
        });
    }

    // <editor-fold defaultstate="collapsed" desc="Generated Code">//GEN-BEGIN:initComponents
    private void initComponents() {

        painelCabecalho = new javax.swing.JPanel();
        lblMarca = new javax.swing.JLabel();
        lblSubtitulo = new javax.swing.JLabel();
        sepCabecalho = new javax.swing.JSeparator();
        painelCorpo = new javax.swing.JPanel();
        painelTopo = new javax.swing.JPanel();
        lblInstancias = new javax.swing.JLabel();
        painelCards = new javax.swing.JPanel();
        card1 = new javax.swing.JPanel();
        info1 = new javax.swing.JPanel();
        lblNome1 = new javax.swing.JLabel();
        lblSaude1 = new javax.swing.JLabel();
        lblTotal1 = new javax.swing.JLabel();
        lblUltima1 = new javax.swing.JLabel();
        card2 = new javax.swing.JPanel();
        info2 = new javax.swing.JPanel();
        lblNome2 = new javax.swing.JLabel();
        lblSaude2 = new javax.swing.JLabel();
        lblTotal2 = new javax.swing.JLabel();
        lblUltima2 = new javax.swing.JLabel();
        cardGlobal = new javax.swing.JPanel();
        infoGlobal = new javax.swing.JPanel();
        lblNomeGlobal = new javax.swing.JLabel();
        lblSaudeGlobal = new javax.swing.JLabel();
        lblTotalGlobal = new javax.swing.JLabel();
        lblUltimaGlobal = new javax.swing.JLabel();
        painelControles = new javax.swing.JPanel();
        lblTarefa = new javax.swing.JLabel();
        painelTarefa = new javax.swing.JPanel();
        lblTipo = new javax.swing.JLabel();
        cbxTipo = new javax.swing.JComboBox<>();
        lblEntrada = new javax.swing.JLabel();
        tfEntrada = new javax.swing.JTextField();
        btnEnviar = new javax.swing.JButton();
        btnSeis = new javax.swing.JButton();
        btnVarias = new javax.swing.JButton();
        painelBotoes = new javax.swing.JPanel();
        btnAtualizar = new javax.swing.JButton();
        btnEstado = new javax.swing.JButton();
        btnGlobal = new javax.swing.JButton();
        btnLimpar = new javax.swing.JButton();
        painelRegistro = new javax.swing.JPanel();
        lblRegistro = new javax.swing.JLabel();
        scrollRegistro = new javax.swing.JScrollPane();
        tpRegistro = new javax.swing.JTextPane();
        painelRodape = new javax.swing.JPanel();
        lblStatus = new javax.swing.JLabel();

        setDefaultCloseOperation(javax.swing.WindowConstants.EXIT_ON_CLOSE);
        setTitle("CloudForge - Cliente");
        painelCabecalho.setBackground(new java.awt.Color(244, 244, 242));
        painelCabecalho.setBorder(javax.swing.BorderFactory.createEmptyBorder(16, 24, 0, 24));
        painelCabecalho.setLayout(new java.awt.BorderLayout());
        lblMarca.setBorder(javax.swing.BorderFactory.createEmptyBorder(0, 0, 12, 0));
        lblMarca.setFont(new java.awt.Font("Segoe UI", 1, 26)); // NOI18N
        lblMarca.setForeground(new java.awt.Color(21, 21, 21));
        lblMarca.setText("<html>Cloud<font face=\"Georgia\"><i>forge</i></font></html>");
        painelCabecalho.add(lblMarca, java.awt.BorderLayout.WEST);

        lblSubtitulo.setBorder(javax.swing.BorderFactory.createEmptyBorder(0, 0, 12, 0));
        lblSubtitulo.setFont(new java.awt.Font("Segoe UI", 0, 12)); // NOI18N
        lblSubtitulo.setForeground(new java.awt.Color(92, 105, 98));
        lblSubtitulo.setText("nomes localhost:50050  ·  health antes de cada requisição  ·  deadline 3 s");
        painelCabecalho.add(lblSubtitulo, java.awt.BorderLayout.EAST);

        painelCabecalho.add(sepCabecalho, java.awt.BorderLayout.SOUTH);

        getContentPane().add(painelCabecalho, java.awt.BorderLayout.NORTH);

        painelCorpo.setBackground(new java.awt.Color(244, 244, 242));
        painelCorpo.setBorder(javax.swing.BorderFactory.createEmptyBorder(14, 24, 8, 24));
        painelCorpo.setLayout(new java.awt.BorderLayout());
        painelTopo.setBackground(new java.awt.Color(244, 244, 242));
        painelTopo.setLayout(new java.awt.BorderLayout());
        lblInstancias.setBorder(javax.swing.BorderFactory.createEmptyBorder(0, 0, 8, 0));
        lblInstancias.setFont(new java.awt.Font("Segoe UI", 1, 13)); // NOI18N
        lblInstancias.setForeground(new java.awt.Color(92, 105, 98));
        lblInstancias.setText("Instâncias");
        painelTopo.add(lblInstancias, java.awt.BorderLayout.NORTH);

        painelCards.setBackground(new java.awt.Color(244, 244, 242));
        painelCards.setLayout(new java.awt.GridLayout(1, 0, 12, 0));
        card1.setBackground(new java.awt.Color(252, 252, 251));
        card1.setBorder(javax.swing.BorderFactory.createLineBorder(new java.awt.Color(210, 213, 211)));
        card1.setLayout(new java.awt.BorderLayout());
        info1.setBackground(new java.awt.Color(252, 252, 251));
        info1.setBorder(javax.swing.BorderFactory.createEmptyBorder(12, 14, 12, 14));
        info1.setLayout(new java.awt.GridLayout(0, 1, 0, 4));
        lblNome1.setFont(new java.awt.Font("Segoe UI", 1, 13)); // NOI18N
        lblNome1.setForeground(new java.awt.Color(21, 21, 21));
        lblNome1.setText("Servidor 1");
        info1.add(lblNome1);

        lblSaude1.setFont(new java.awt.Font("Consolas", 0, 13)); // NOI18N
        lblSaude1.setForeground(new java.awt.Color(92, 105, 98));
        lblSaude1.setText("aguardando...");
        info1.add(lblSaude1);

        lblTotal1.setFont(new java.awt.Font("Consolas", 0, 12)); // NOI18N
        lblTotal1.setForeground(new java.awt.Color(21, 21, 21));
        lblTotal1.setText(" ");
        info1.add(lblTotal1);

        lblUltima1.setFont(new java.awt.Font("Consolas", 0, 12)); // NOI18N
        lblUltima1.setForeground(new java.awt.Color(92, 105, 98));
        lblUltima1.setText(" ");
        info1.add(lblUltima1);

        card1.add(info1, java.awt.BorderLayout.CENTER);

        painelCards.add(card1);

        card2.setBackground(new java.awt.Color(252, 252, 251));
        card2.setBorder(javax.swing.BorderFactory.createLineBorder(new java.awt.Color(210, 213, 211)));
        card2.setLayout(new java.awt.BorderLayout());
        info2.setBackground(new java.awt.Color(252, 252, 251));
        info2.setBorder(javax.swing.BorderFactory.createEmptyBorder(12, 14, 12, 14));
        info2.setLayout(new java.awt.GridLayout(0, 1, 0, 4));
        lblNome2.setFont(new java.awt.Font("Segoe UI", 1, 13)); // NOI18N
        lblNome2.setForeground(new java.awt.Color(21, 21, 21));
        lblNome2.setText("Servidor 2");
        info2.add(lblNome2);

        lblSaude2.setFont(new java.awt.Font("Consolas", 0, 13)); // NOI18N
        lblSaude2.setForeground(new java.awt.Color(92, 105, 98));
        lblSaude2.setText("aguardando...");
        info2.add(lblSaude2);

        lblTotal2.setFont(new java.awt.Font("Consolas", 0, 12)); // NOI18N
        lblTotal2.setForeground(new java.awt.Color(21, 21, 21));
        lblTotal2.setText(" ");
        info2.add(lblTotal2);

        lblUltima2.setFont(new java.awt.Font("Consolas", 0, 12)); // NOI18N
        lblUltima2.setForeground(new java.awt.Color(92, 105, 98));
        lblUltima2.setText(" ");
        info2.add(lblUltima2);

        card2.add(info2, java.awt.BorderLayout.CENTER);

        painelCards.add(card2);

        cardGlobal.setBackground(new java.awt.Color(252, 252, 251));
        cardGlobal.setBorder(javax.swing.BorderFactory.createLineBorder(new java.awt.Color(210, 213, 211)));
        cardGlobal.setLayout(new java.awt.BorderLayout());
        infoGlobal.setBackground(new java.awt.Color(252, 252, 251));
        infoGlobal.setBorder(javax.swing.BorderFactory.createEmptyBorder(12, 14, 12, 14));
        infoGlobal.setLayout(new java.awt.GridLayout(0, 1, 0, 4));
        lblNomeGlobal.setFont(new java.awt.Font("Segoe UI", 1, 13)); // NOI18N
        lblNomeGlobal.setForeground(new java.awt.Color(21, 21, 21));
        lblNomeGlobal.setText("Histórico global");
        infoGlobal.add(lblNomeGlobal);

        lblSaudeGlobal.setFont(new java.awt.Font("Consolas", 0, 13)); // NOI18N
        lblSaudeGlobal.setForeground(new java.awt.Color(92, 105, 98));
        lblSaudeGlobal.setText("aguardando...");
        infoGlobal.add(lblSaudeGlobal);

        lblTotalGlobal.setFont(new java.awt.Font("Consolas", 0, 12)); // NOI18N
        lblTotalGlobal.setForeground(new java.awt.Color(21, 21, 21));
        lblTotalGlobal.setText(" ");
        infoGlobal.add(lblTotalGlobal);

        lblUltimaGlobal.setFont(new java.awt.Font("Consolas", 0, 12)); // NOI18N
        lblUltimaGlobal.setForeground(new java.awt.Color(92, 105, 98));
        lblUltimaGlobal.setText(" ");
        infoGlobal.add(lblUltimaGlobal);

        cardGlobal.add(infoGlobal, java.awt.BorderLayout.CENTER);

        painelCards.add(cardGlobal);

        painelTopo.add(painelCards, java.awt.BorderLayout.CENTER);

        painelControles.setBackground(new java.awt.Color(244, 244, 242));
        painelControles.setBorder(javax.swing.BorderFactory.createEmptyBorder(16, 0, 12, 0));
        painelControles.setLayout(new java.awt.BorderLayout());
        lblTarefa.setBorder(javax.swing.BorderFactory.createEmptyBorder(0, 0, 8, 0));
        lblTarefa.setFont(new java.awt.Font("Segoe UI", 1, 13)); // NOI18N
        lblTarefa.setForeground(new java.awt.Color(92, 105, 98));
        lblTarefa.setText("Tarefa");
        painelControles.add(lblTarefa, java.awt.BorderLayout.NORTH);

        painelTarefa.setBackground(new java.awt.Color(244, 244, 242));
        painelTarefa.setLayout(new java.awt.FlowLayout(java.awt.FlowLayout.LEFT));
        lblTipo.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        lblTipo.setForeground(new java.awt.Color(92, 105, 98));
        lblTipo.setText("Tipo");
        painelTarefa.add(lblTipo);

        cbxTipo.setFont(new java.awt.Font("Consolas", 0, 13)); // NOI18N
        cbxTipo.setModel(new javax.swing.DefaultComboBoxModel<>(new String[] { "CALCULO", "PROCESSAMENTO_DADOS", "HASH" }));
        painelTarefa.add(cbxTipo);

        lblEntrada.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        lblEntrada.setForeground(new java.awt.Color(92, 105, 98));
        lblEntrada.setText("Entrada");
        painelTarefa.add(lblEntrada);

        tfEntrada.setFont(new java.awt.Font("Consolas", 0, 13)); // NOI18N
        tfEntrada.setColumns(16);
        tfEntrada.setText("5");
        painelTarefa.add(tfEntrada);

        btnEnviar.setBackground(new java.awt.Color(79, 95, 214));
        btnEnviar.setFont(new java.awt.Font("Segoe UI", 1, 13)); // NOI18N
        btnEnviar.setForeground(new java.awt.Color(255, 255, 255));
        btnEnviar.setText("Enviar");
        btnEnviar.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnEnviarActionPerformed(evt);
            }
        });
        painelTarefa.add(btnEnviar);

        btnSeis.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        btnSeis.setText("Alternar 6");
        btnSeis.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnSeisActionPerformed(evt);
            }
        });
        painelTarefa.add(btnSeis);

        btnVarias.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        btnVarias.setText("Concorrência (20)");
        btnVarias.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnVariasActionPerformed(evt);
            }
        });
        painelTarefa.add(btnVarias);

        painelControles.add(painelTarefa, java.awt.BorderLayout.CENTER);

        painelBotoes.setBackground(new java.awt.Color(244, 244, 242));
        painelBotoes.setLayout(new java.awt.FlowLayout(java.awt.FlowLayout.LEFT));
        btnAtualizar.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        btnAtualizar.setText("Atualizar lista");
        btnAtualizar.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnAtualizarActionPerformed(evt);
            }
        });
        painelBotoes.add(btnAtualizar);

        btnEstado.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        btnEstado.setText("Ver estado");
        btnEstado.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnEstadoActionPerformed(evt);
            }
        });
        painelBotoes.add(btnEstado);

        btnGlobal.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        btnGlobal.setText("Ver histórico global");
        btnGlobal.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnGlobalActionPerformed(evt);
            }
        });
        painelBotoes.add(btnGlobal);

        btnLimpar.setFont(new java.awt.Font("Segoe UI", 0, 13)); // NOI18N
        btnLimpar.setText("Limpar");
        btnLimpar.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnLimparActionPerformed(evt);
            }
        });
        painelBotoes.add(btnLimpar);

        painelControles.add(painelBotoes, java.awt.BorderLayout.SOUTH);

        painelTopo.add(painelControles, java.awt.BorderLayout.SOUTH);

        painelCorpo.add(painelTopo, java.awt.BorderLayout.NORTH);

        painelRegistro.setBackground(new java.awt.Color(244, 244, 242));
        painelRegistro.setLayout(new java.awt.BorderLayout());
        lblRegistro.setBorder(javax.swing.BorderFactory.createEmptyBorder(0, 0, 8, 0));
        lblRegistro.setFont(new java.awt.Font("Segoe UI", 1, 13)); // NOI18N
        lblRegistro.setForeground(new java.awt.Color(92, 105, 98));
        lblRegistro.setText("Registro");
        painelRegistro.add(lblRegistro, java.awt.BorderLayout.NORTH);

        scrollRegistro.setPreferredSize(new java.awt.Dimension(940, 300));
        tpRegistro.setBackground(new java.awt.Color(252, 252, 251));
        tpRegistro.setBorder(javax.swing.BorderFactory.createEmptyBorder(10, 12, 10, 12));
        tpRegistro.setEditable(false);
        tpRegistro.setFont(new java.awt.Font("Consolas", 0, 13)); // NOI18N
        scrollRegistro.setViewportView(tpRegistro);

        painelRegistro.add(scrollRegistro, java.awt.BorderLayout.CENTER);

        painelCorpo.add(painelRegistro, java.awt.BorderLayout.CENTER);

        getContentPane().add(painelCorpo, java.awt.BorderLayout.CENTER);

        painelRodape.setBackground(new java.awt.Color(244, 244, 242));
        painelRodape.setBorder(javax.swing.BorderFactory.createEmptyBorder(4, 24, 12, 24));
        painelRodape.setLayout(new java.awt.BorderLayout());
        lblStatus.setFont(new java.awt.Font("Consolas", 0, 12)); // NOI18N
        lblStatus.setForeground(new java.awt.Color(92, 105, 98));
        lblStatus.setText("verde respondeu  ·  âmbar pulou (NOT_SERVING ou fora do ar)  ·  vermelho falha  ·  índigo estado");
        painelRodape.add(lblStatus, java.awt.BorderLayout.WEST);

        getContentPane().add(painelRodape, java.awt.BorderLayout.SOUTH);

        pack();
    }// </editor-fold>//GEN-END:initComponents

    private void btnEnviarActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnEnviarActionPerformed
        // lê a tela aqui (na thread do Swing) e faz a chamada numa thread separada: a tela não trava
        TipoTarefa tipo = tipoEscolhido();
        String entrada = tfEntrada.getText();
        new Thread(() -> enviarTarefa(tipo, entrada)).start();
    }//GEN-LAST:event_btnEnviarActionPerformed

    private void btnSeisActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnSeisActionPerformed
        // 6 envios seguidos, um depois do outro: mostra o rodízio alternando os servidores
        TipoTarefa tipo = tipoEscolhido();
        String entrada = tfEntrada.getText();
        new Thread(() -> {
            for (int n = 0; n < 6; n++) {
                enviarTarefa(tipo, entrada);
            }
        }).start();
    }//GEN-LAST:event_btnSeisActionPerformed

    private void btnVariasActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnVariasActionPerformed
        // 20 threads ao mesmo tempo: nenhum número pode se repetir dentro de uma instância
        TipoTarefa tipo = tipoEscolhido();
        String entrada = tfEntrada.getText();
        for (int n = 0; n < 20; n++) {
            new Thread(() -> enviarTarefa(tipo, entrada)).start();
        }
    }//GEN-LAST:event_btnVariasActionPerformed

    private void btnAtualizarActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnAtualizarActionPerformed
        // pede ao serviço de nomes a lista de servidores
        atualizarLista();
    }//GEN-LAST:event_btnAtualizarActionPerformed

    private void btnEstadoActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnEstadoActionPerformed
        // mostra o contador e as 5 últimas tarefas de cada servidor (numa thread separada)
        new Thread(this::verEstado).start();
    }//GEN-LAST:event_btnEstadoActionPerformed

    private void btnGlobalActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnGlobalActionPerformed
        // mostra o histórico global (bônus), numa thread separada
        new Thread(this::verHistoricoGlobal).start();
    }//GEN-LAST:event_btnGlobalActionPerformed

    private void btnLimparActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnLimparActionPerformed
        // limpa o registro
        tpRegistro.setText("");
    }//GEN-LAST:event_btnLimparActionPerformed

    // Variables declaration - do not modify//GEN-BEGIN:variables
    private javax.swing.JButton btnAtualizar;
    private javax.swing.JButton btnEnviar;
    private javax.swing.JButton btnEstado;
    private javax.swing.JButton btnGlobal;
    private javax.swing.JButton btnLimpar;
    private javax.swing.JButton btnSeis;
    private javax.swing.JButton btnVarias;
    private javax.swing.JPanel card1;
    private javax.swing.JPanel card2;
    private javax.swing.JPanel cardGlobal;
    private javax.swing.JComboBox<String> cbxTipo;
    private javax.swing.JPanel info1;
    private javax.swing.JPanel info2;
    private javax.swing.JPanel infoGlobal;
    private javax.swing.JLabel lblEntrada;
    private javax.swing.JLabel lblInstancias;
    private javax.swing.JLabel lblMarca;
    private javax.swing.JLabel lblNome1;
    private javax.swing.JLabel lblNome2;
    private javax.swing.JLabel lblNomeGlobal;
    private javax.swing.JLabel lblRegistro;
    private javax.swing.JLabel lblSaude1;
    private javax.swing.JLabel lblSaude2;
    private javax.swing.JLabel lblSaudeGlobal;
    private javax.swing.JLabel lblStatus;
    private javax.swing.JLabel lblSubtitulo;
    private javax.swing.JLabel lblTarefa;
    private javax.swing.JLabel lblTipo;
    private javax.swing.JLabel lblTotal1;
    private javax.swing.JLabel lblTotal2;
    private javax.swing.JLabel lblTotalGlobal;
    private javax.swing.JLabel lblUltima1;
    private javax.swing.JLabel lblUltima2;
    private javax.swing.JLabel lblUltimaGlobal;
    private javax.swing.JPanel painelBotoes;
    private javax.swing.JPanel painelCabecalho;
    private javax.swing.JPanel painelCards;
    private javax.swing.JPanel painelControles;
    private javax.swing.JPanel painelCorpo;
    private javax.swing.JPanel painelRegistro;
    private javax.swing.JPanel painelRodape;
    private javax.swing.JPanel painelTarefa;
    private javax.swing.JPanel painelTopo;
    private javax.swing.JScrollPane scrollRegistro;
    private javax.swing.JSeparator sepCabecalho;
    private javax.swing.JTextField tfEntrada;
    private javax.swing.JTextPane tpRegistro;
    // End of variables declaration//GEN-END:variables
}
