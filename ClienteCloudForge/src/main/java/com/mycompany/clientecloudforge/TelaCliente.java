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
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import javax.swing.SwingUtilities;

public class TelaCliente extends javax.swing.JFrame {

    // prazo (deadline) que o cliente dá para o servidor responder
    private static final long PRAZO_SEGUNDOS = 3;
    // prazo do Health Check, menor que o da tarefa
    private static final long PRAZO_HEALTH_SEGUNDOS = 2;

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

    /**
     * Creates new form TelaCliente
     */
    public TelaCliente() {
        initComponents();
        setLocationRelativeTo(null);   // abre no centro da tela
        atualizarLista();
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
            log(mensagemDeErro("serviço de nomes", e));
            return;
        }

        // monta a lista nova separada, sem mexer na que as threads estão usando
        List<Servidor> nova = new ArrayList<>();
        ManagedChannel novoCanalHistorico = null;
        HistoricoServiceGrpc.HistoricoServiceBlockingStub novoHistorico = null;
        String nomes = "";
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
                nomes += inst.getId() + "   ";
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

        lblServidores.setText(nova.isEmpty() ? "(nenhum)" : nomes);
        log("Serviço de nomes informou " + nova.size() + " servidor(es)"
                + (novoHistorico != null ? " e o serviço de histórico." : "."));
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
        for (int tentativa = 0; tentativa < atual.size(); tentativa++) {
            Servidor s = atual.get(avancarIndice(atual.size()));
            try {
                HealthCheckResponse r = s.health()
                        .withDeadlineAfter(PRAZO_HEALTH_SEGUNDOS, TimeUnit.SECONDS)
                        .check(HealthCheckRequest.newBuilder().setService("").build());
                if (r.getStatus() == HealthCheckResponse.ServingStatus.SERVING) {
                    return s;   // saudável: envia a requisição para este
                }
                log("Pulou " + s.inst().getId() + ": " + r.getStatus());
            } catch (StatusRuntimeException e) {
                // fora do ar ou deadline estourado: tenta o próximo
                log("Pulou " + s.inst().getId() + ": " + e.getStatus().getCode());
            }
        }
        return null;   // testou todos e nenhum está saudável
    }

    // escolhe o servidor pelo rodízio, chama com deadline e trata a falha
    private void enviarTarefa(TipoTarefa tipo, String entrada) {
        Servidor s = escolherServidor();
        if (s == null) {
            log("Nenhum servidor disponível: todos fora do ar ou NOT_SERVING.");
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
            String global = r.getNumeroGlobal() > 0 ? " | global #" + r.getNumeroGlobal() : "";
            log("Respondeu " + r.getInstancia() + " | tarefa #" + r.getIdTarefa() + global + " | " + r.getResultado());
        } catch (StatusRuntimeException e) {
            // o erro é mostrado e o cliente continua funcionando
            log(mensagemDeErro(s.inst().getId(), e));
        }
    }

    // pergunta o estado de cada servidor da lista
    private void verEstado() {
        for (Servidor s : servidores) {
            try {
                Estado estado = s.stub()
                        .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                        .obterEstado(Vazio.getDefaultInstance());
                log("Estado de " + estado.getInstancia() + ": total processado = " + estado.getTotalProcessado());
                for (String linha : estado.getHistoricoList()) {
                    log("      " + linha);
                }
            } catch (StatusRuntimeException e) {
                log(mensagemDeErro(s.inst().getId(), e));
            }
        }
    }

    // bônus: lista o histórico com as tarefas de todas as instâncias
    private void verHistoricoGlobal() {
        HistoricoServiceGrpc.HistoricoServiceBlockingStub stub = historico;
        if (stub == null) {
            log("Serviço de histórico não encontrado. Ligue o ServicoHistorico e clique em Atualizar lista.");
            return;
        }
        try {
            HistoricoGlobal h = stub
                    .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                    .listar(Vazio.getDefaultInstance());
            log("Histórico global: total = " + h.getTotal() + " (últimos 10)");
            for (RegistroGlobal reg : h.getRegistrosList()) {
                log("      global #" + reg.getNumeroGlobal() + "  " + reg.getInstancia()
                        + " tarefa #" + reg.getIdTarefa() + "  " + reg.getDescricao());
            }
        } catch (StatusRuntimeException e) {
            log(mensagemDeErro("serviço de histórico", e));
        }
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

    // escreve na tela (invokeLater: pode ser chamado de qualquer thread)
    private void log(String texto) {
        SwingUtilities.invokeLater(() -> {
            taResposta.append(texto + "\n");
            taResposta.setCaretPosition(taResposta.getDocument().getLength());
        });
    }

    // <editor-fold defaultstate="collapsed" desc="Generated Code">//GEN-BEGIN:initComponents
    private void initComponents() {

        painelTopo = new javax.swing.JPanel();
        painelServidor = new javax.swing.JPanel();
        btnAtualizar = new javax.swing.JButton();
        lblServidor = new javax.swing.JLabel();
        lblServidores = new javax.swing.JLabel();
        painelTarefa = new javax.swing.JPanel();
        lblTipo = new javax.swing.JLabel();
        cbxTipo = new javax.swing.JComboBox<>();
        lblEntrada = new javax.swing.JLabel();
        tfEntrada = new javax.swing.JTextField();
        painelBotoes = new javax.swing.JPanel();
        btnEnviar = new javax.swing.JButton();
        btnSeis = new javax.swing.JButton();
        btnVarias = new javax.swing.JButton();
        btnEstado = new javax.swing.JButton();
        btnGlobal = new javax.swing.JButton();
        scrollResposta = new javax.swing.JScrollPane();
        taResposta = new javax.swing.JTextArea();
        painelRodape = new javax.swing.JPanel();
        btnLimpar = new javax.swing.JButton();
        lblStatus = new javax.swing.JLabel();

        setDefaultCloseOperation(javax.swing.WindowConstants.EXIT_ON_CLOSE);
        setTitle("CloudForge - Cliente");
        painelTopo.setLayout(new java.awt.BorderLayout());
        painelServidor.setLayout(new java.awt.FlowLayout(java.awt.FlowLayout.LEFT));
        btnAtualizar.setText("Atualizar lista");
        btnAtualizar.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnAtualizarActionPerformed(evt);
            }
        });
        painelServidor.add(btnAtualizar);

        lblServidor.setText("Servidores:");
        painelServidor.add(lblServidor);

        lblServidores.setText("(nenhum)");
        painelServidor.add(lblServidores);

        painelTopo.add(painelServidor, java.awt.BorderLayout.NORTH);

        painelTarefa.setLayout(new java.awt.FlowLayout(java.awt.FlowLayout.LEFT));
        lblTipo.setText("Tipo:");
        painelTarefa.add(lblTipo);

        cbxTipo.setModel(new javax.swing.DefaultComboBoxModel<>(new String[] { "CALCULO", "PROCESSAMENTO_DADOS", "HASH" }));
        painelTarefa.add(cbxTipo);

        lblEntrada.setText("Entrada:");
        painelTarefa.add(lblEntrada);

        tfEntrada.setColumns(10);
        tfEntrada.setText("5");
        painelTarefa.add(tfEntrada);

        painelTopo.add(painelTarefa, java.awt.BorderLayout.CENTER);

        painelBotoes.setLayout(new java.awt.FlowLayout(java.awt.FlowLayout.LEFT));
        btnEnviar.setText("Enviar");
        btnEnviar.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnEnviarActionPerformed(evt);
            }
        });
        painelBotoes.add(btnEnviar);

        btnSeis.setText("Enviar 6 seguidas");
        btnSeis.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnSeisActionPerformed(evt);
            }
        });
        painelBotoes.add(btnSeis);

        btnVarias.setText("Enviar 20 juntas");
        btnVarias.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnVariasActionPerformed(evt);
            }
        });
        painelBotoes.add(btnVarias);

        btnEstado.setText("Ver estado");
        btnEstado.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnEstadoActionPerformed(evt);
            }
        });
        painelBotoes.add(btnEstado);

        btnGlobal.setText("Ver histórico global");
        btnGlobal.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnGlobalActionPerformed(evt);
            }
        });
        painelBotoes.add(btnGlobal);

        painelTopo.add(painelBotoes, java.awt.BorderLayout.SOUTH);

        getContentPane().add(painelTopo, java.awt.BorderLayout.NORTH);

        scrollResposta.setPreferredSize(new java.awt.Dimension(860, 420));
        taResposta.setEditable(false);
        taResposta.setColumns(20);
        taResposta.setLineWrap(true);
        taResposta.setRows(5);
        scrollResposta.setViewportView(taResposta);

        getContentPane().add(scrollResposta, java.awt.BorderLayout.CENTER);

        painelRodape.setLayout(new java.awt.FlowLayout(java.awt.FlowLayout.LEFT));
        btnLimpar.setText("Limpar");
        btnLimpar.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent evt) {
                btnLimparActionPerformed(evt);
            }
        });
        painelRodape.add(btnLimpar);

        lblStatus.setText("Serviço de nomes: localhost:50050 | rodízio com Health Check");
        painelRodape.add(lblStatus);

        getContentPane().add(painelRodape, java.awt.BorderLayout.SOUTH);

        pack();
    }// </editor-fold>//GEN-END:initComponents

    private void btnAtualizarActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnAtualizarActionPerformed
        // pede ao serviço de nomes a lista de servidores
        atualizarLista();
    }//GEN-LAST:event_btnAtualizarActionPerformed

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

    private void btnEstadoActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnEstadoActionPerformed
        // mostra o contador e o histórico de cada servidor (numa thread separada)
        new Thread(this::verEstado).start();
    }//GEN-LAST:event_btnEstadoActionPerformed

    private void btnGlobalActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnGlobalActionPerformed
        // mostra o histórico global (bônus), numa thread separada
        new Thread(this::verHistoricoGlobal).start();
    }//GEN-LAST:event_btnGlobalActionPerformed

    private void btnLimparActionPerformed(java.awt.event.ActionEvent evt) {//GEN-FIRST:event_btnLimparActionPerformed
        // limpa a área de respostas
        taResposta.setText("");
    }//GEN-LAST:event_btnLimparActionPerformed

    // Variables declaration - do not modify//GEN-BEGIN:variables
    private javax.swing.JButton btnAtualizar;
    private javax.swing.JButton btnEnviar;
    private javax.swing.JButton btnEstado;
    private javax.swing.JButton btnGlobal;
    private javax.swing.JButton btnLimpar;
    private javax.swing.JButton btnSeis;
    private javax.swing.JButton btnVarias;
    private javax.swing.JComboBox<String> cbxTipo;
    private javax.swing.JLabel lblEntrada;
    private javax.swing.JLabel lblServidor;
    private javax.swing.JLabel lblServidores;
    private javax.swing.JLabel lblStatus;
    private javax.swing.JLabel lblTipo;
    private javax.swing.JPanel painelBotoes;
    private javax.swing.JPanel painelRodape;
    private javax.swing.JPanel painelServidor;
    private javax.swing.JPanel painelTarefa;
    private javax.swing.JPanel painelTopo;
    private javax.swing.JScrollPane scrollResposta;
    private javax.swing.JTextArea taResposta;
    private javax.swing.JTextField tfEntrada;
    // End of variables declaration//GEN-END:variables
}
