package com.mycompany.painelcloudforge;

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
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.StatusRuntimeException;
import io.grpc.health.v1.HealthCheckRequest;
import io.grpc.health.v1.HealthCheckResponse;
import io.grpc.health.v1.HealthGrpc;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Ponte do painel da apresentação (BÔNUS, fora do projeto entregue).
 *
 * É um cliente gRPC a mais, igual ao TelaCliente na lógica (rodízio com Health Check),
 * que conta para o navegador cada passo que dá. O navegador recebe os eventos por SSE
 * em /api/eventos e pede ações em /api/acao. Não muda nada nos servidores.
 *
 * Uso: java ... PontePainel [pasta-da-apresentacao]   (abre http://localhost:8090)
 */
public class PontePainel {

    private static final int PORTA_HTTP = 8090;
    private static final long PRAZO_SEGUNDOS = 3;
    private static final long PRAZO_HEALTH_SEGUNDOS = 2;

    private final ManagedChannel canalNomes = ManagedChannelBuilder
            .forAddress("localhost", 50050).usePlaintext().build();

    private record Servidor(Instancia inst, ManagedChannel canal,
            CloudForgeServiceGrpc.CloudForgeServiceBlockingStub stub,
            HealthGrpc.HealthBlockingStub health) {
    }

    private volatile List<Servidor> servidores = List.of();
    private volatile HistoricoServiceGrpc.HistoricoServiceBlockingStub historico;
    private ManagedChannel canalHistorico;
    private int indice = 0;

    private final AtomicInteger numeroPedido = new AtomicInteger();
    private final List<OutputStream> ouvintes = new CopyOnWriteArrayList<>();
    private final Path pasta;

    public PontePainel(Path pasta) {
        this.pasta = pasta;
    }

    public static void main(String[] args) throws Exception {
        Path pasta = Paths.get(args.length > 0 ? args[0] : "..").toAbsolutePath().normalize();
        PontePainel ponte = new PontePainel(pasta);
        ponte.iniciar();
    }

    void iniciar() throws IOException {
        HttpServer http = HttpServer.create(new InetSocketAddress("localhost", PORTA_HTTP), 0);
        http.createContext("/api/eventos", this::eventos);
        http.createContext("/api/acao", this::acao);
        http.createContext("/", this::arquivo);
        http.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        http.start();
        System.out.println("[PAINEL] abra http://localhost:" + PORTA_HTTP + "/  (pasta " + pasta + ")");

        atualizarLista();
        Thread vigia = new Thread(this::vigiar);
        vigia.setDaemon(true);
        vigia.start();
    }

    // ------------------------------------------------------------------ HTTP

    private void arquivo(HttpExchange ex) throws IOException {
        String caminho = URLDecoder.decode(ex.getRequestURI().getPath(), StandardCharsets.UTF_8);
        if (caminho.equals("/")) {
            caminho = "/apresentacao.html";
        }
        Path alvo = pasta.resolve(caminho.substring(1)).normalize();
        if (!alvo.startsWith(pasta) || !Files.isRegularFile(alvo)) {
            responder(ex, 404, "text/plain", "nao encontrado".getBytes(StandardCharsets.UTF_8));
            return;
        }
        responder(ex, 200, tipo(alvo.toString()), Files.readAllBytes(alvo));
    }

    private static String tipo(String nome) {
        if (nome.endsWith(".html")) return "text/html; charset=utf-8";
        if (nome.endsWith(".css")) return "text/css; charset=utf-8";
        if (nome.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (nome.endsWith(".svg")) return "image/svg+xml";
        if (nome.endsWith(".png")) return "image/png";
        if (nome.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private static void responder(HttpExchange ex, int status, String tipo, byte[] corpo) throws IOException {
        ex.getResponseHeaders().set("Content-Type", tipo);
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        ex.sendResponseHeaders(status, corpo.length);
        try (OutputStream out = ex.getResponseBody()) {
            out.write(corpo);
        }
    }

    // SSE: a conexão fica aberta e cada evento vira uma linha "data: {...}"
    private void eventos(HttpExchange ex) throws IOException {
        ex.getResponseHeaders().set("Content-Type", "text/event-stream; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        ex.sendResponseHeaders(200, 0);
        OutputStream out = ex.getResponseBody();
        ouvintes.add(out);
        enviarPara(out, "{\"tipo\":\"ola\"}");
    }

    private void acao(HttpExchange ex) throws IOException {
        Map<String, String> p = parametros(ex.getRequestURI().getRawQuery());
        String nome = p.getOrDefault("nome", "");
        TipoTarefa tipo;
        try {
            tipo = TipoTarefa.valueOf(p.getOrDefault("tipo", "CALCULO"));
        } catch (IllegalArgumentException e) {
            tipo = TipoTarefa.CALCULO;
        }
        String entrada = p.getOrDefault("entrada", "5");
        TipoTarefa t = tipo;
        switch (nome) {
            case "enviar" -> new Thread(() -> enviarTarefa(t, entrada)).start();
            case "rr6" -> new Thread(() -> {
                for (int n = 0; n < 6; n++) enviarTarefa(t, entrada);
            }).start();
            case "conc20" -> {
                for (int n = 0; n < 20; n++) new Thread(() -> enviarTarefa(t, entrada)).start();
            }
            case "estado" -> new Thread(this::verEstado).start();
            case "global" -> new Thread(this::verHistoricoGlobal).start();
            case "atualizar" -> new Thread(this::atualizarLista).start();
            default -> {
                responder(ex, 400, "text/plain", "acao desconhecida".getBytes(StandardCharsets.UTF_8));
                return;
            }
        }
        responder(ex, 202, "text/plain", "ok".getBytes(StandardCharsets.UTF_8));
    }

    private static Map<String, String> parametros(String query) {
        Map<String, String> m = new HashMap<>();
        if (query == null) return m;
        for (String par : query.split("&")) {
            int i = par.indexOf('=');
            if (i > 0) {
                m.put(URLDecoder.decode(par.substring(0, i), StandardCharsets.UTF_8),
                        URLDecoder.decode(par.substring(i + 1), StandardCharsets.UTF_8));
            }
        }
        return m;
    }

    private void emitir(String json) {
        for (OutputStream out : ouvintes) {
            enviarPara(out, json);
        }
    }

    private void enviarPara(OutputStream out, String json) {
        try {
            synchronized (out) {
                out.write(("data: " + json + "\n\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
        } catch (IOException e) {
            ouvintes.remove(out);   // navegador fechou
        }
    }

    // monta {"a":"b",...} a partir de pares chave, valor
    private static String json(Object... kv) {
        StringBuilder sb = new StringBuilder("{");
        for (int i = 0; i < kv.length; i += 2) {
            if (i > 0) sb.append(',');
            sb.append('"').append(kv[i]).append("\":");
            Object v = kv[i + 1];
            if (v instanceof Number || v instanceof Boolean) {
                sb.append(v);
            } else if (v instanceof RawJson r) {
                sb.append(r.texto());
            } else {
                sb.append('"').append(escapar(String.valueOf(v))).append('"');
            }
        }
        return sb.append('}').toString();
    }

    private record RawJson(String texto) {
    }

    private static String escapar(String s) {
        StringBuilder sb = new StringBuilder();
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        return sb.toString();
    }

    private void log(String texto, String cor) {
        emitir(json("tipo", "log", "texto", texto, "cor", cor));
    }

    // ------------------------------------------------------------- gRPC (mesma lógica do TelaCliente)

    private synchronized void atualizarLista() {
        List<Instancia> lista;
        try {
            lista = NomesServiceGrpc.newBlockingStub(canalNomes)
                    .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                    .listar(Vazio.getDefaultInstance())
                    .getInstanciasList();
        } catch (StatusRuntimeException e) {
            emitir(json("tipo", "nomes", "ok", false));
            log("Serviço de nomes: " + e.getStatus().getCode(), "vermelho");
            return;
        }
        List<Servidor> nova = new ArrayList<>();
        ManagedChannel novoCanalHistorico = null;
        HistoricoServiceGrpc.HistoricoServiceBlockingStub novoHistorico = null;
        for (Instancia inst : lista) {
            ManagedChannel canal = ManagedChannelBuilder
                    .forAddress(inst.getHost(), inst.getPorta()).usePlaintext().build();
            if (inst.getId().equals("historico")) {
                novoCanalHistorico = canal;
                novoHistorico = HistoricoServiceGrpc.newBlockingStub(canal);
            } else {
                nova.add(new Servidor(inst, canal,
                        CloudForgeServiceGrpc.newBlockingStub(canal), HealthGrpc.newBlockingStub(canal)));
            }
        }
        List<Servidor> antiga = servidores;
        servidores = List.copyOf(nova);
        for (Servidor s : antiga) s.canal().shutdown();
        if (canalHistorico != null) canalHistorico.shutdown();
        canalHistorico = novoCanalHistorico;
        historico = novoHistorico;

        StringBuilder ids = new StringBuilder("[");
        for (int i = 0; i < nova.size(); i++) {
            if (i > 0) ids.append(',');
            ids.append('"').append(escapar(nova.get(i).inst().getId())).append('"');
        }
        ids.append(']');
        emitir(json("tipo", "lista", "servidores", new RawJson(ids.toString()), "historico", novoHistorico != null));
        log("Serviço de nomes informou " + nova.size() + " servidor(es)"
                + (novoHistorico != null ? " e o serviço de histórico." : "."), "azul");
    }

    private synchronized int avancarIndice(int tamanho) {
        int atual = indice % tamanho;
        indice = (atual + 1) % tamanho;
        return atual;
    }

    private Servidor escolherServidor(int pedido) {
        if (servidores.isEmpty()) atualizarLista();
        List<Servidor> atual = servidores;
        if (atual.isEmpty()) return null;
        int inicio = avancarIndice(atual.size());
        emitir(json("tipo", "rodizio", "pedido", pedido, "indice", inicio,
                "proximo", (inicio + 1) % atual.size()));
        for (int tentativa = 0; tentativa < atual.size(); tentativa++) {
            Servidor s = atual.get((inicio + tentativa) % atual.size());
            String id = s.inst().getId();
            emitir(json("tipo", "health", "pedido", pedido, "servidor", id));
            String status;
            try {
                HealthCheckResponse r = s.health()
                        .withDeadlineAfter(PRAZO_HEALTH_SEGUNDOS, TimeUnit.SECONDS)
                        .check(HealthCheckRequest.newBuilder().setService("").build());
                status = r.getStatus().toString();
            } catch (StatusRuntimeException e) {
                status = e.getStatus().getCode().toString();
            }
            emitir(json("tipo", "healthResp", "pedido", pedido, "servidor", id, "status", status));
            if (status.equals("SERVING")) return s;
            log("Pulou " + id + ": " + status, "amarelo");
        }
        return null;
    }

    private void enviarTarefa(TipoTarefa tipo, String entrada) {
        int pedido = numeroPedido.incrementAndGet();
        Servidor s = escolherServidor(pedido);
        if (s == null) {
            emitir(json("tipo", "nenhum", "pedido", pedido));
            log("Nenhum servidor disponível: todos fora do ar ou NOT_SERVING.", "vermelho");
            return;
        }
        String id = s.inst().getId();
        emitir(json("tipo", "envio", "pedido", pedido, "servidor", id, "tarefa", tipo + " " + entrada));
        long t0 = System.nanoTime();
        try {
            TarefaResponse r = s.stub()
                    .withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                    .executarTarefa(TarefaRequest.newBuilder().setTipo(tipo).setEntrada(entrada).build());
            long ms = (System.nanoTime() - t0) / 1_000_000;
            emitir(json("tipo", "resposta", "pedido", pedido, "servidor", r.getInstancia(),
                    "idTarefa", r.getIdTarefa(), "global", r.getNumeroGlobal(), "ms", ms,
                    "resultado", r.getResultado()));
            String global = r.getNumeroGlobal() > 0 ? "  |  global #" + r.getNumeroGlobal() : "";
            log("Respondeu " + r.getInstancia() + "  |  tarefa #" + r.getIdTarefa() + global
                    + "  |  " + r.getResultado(), "verde");
        } catch (StatusRuntimeException e) {
            long ms = (System.nanoTime() - t0) / 1_000_000;
            String codigo = e.getStatus().getCode().toString();
            emitir(json("tipo", "erro", "pedido", pedido, "servidor", id, "codigo", codigo, "ms", ms));
            log("FALHA em " + id + ": " + codigo
                    + (e.getStatus().getDescription() != null ? " - " + e.getStatus().getDescription() : ""), "vermelho");
        }
    }

    private void verEstado() {
        for (Servidor s : servidores) {
            try {
                Estado e = s.stub().withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                        .obterEstado(Vazio.getDefaultInstance());
                log("Estado de " + e.getInstancia() + ": total processado = " + e.getTotalProcessado(), "azul");
                for (String linha : e.getHistoricoList()) log("      " + linha, "azul");
            } catch (StatusRuntimeException ex) {
                log("Estado de " + s.inst().getId() + ": " + ex.getStatus().getCode(), "vermelho");
            }
        }
    }

    private void verHistoricoGlobal() {
        HistoricoServiceGrpc.HistoricoServiceBlockingStub stub = historico;
        if (stub == null) {
            log("Serviço de histórico não encontrado. Ligue o ServicoHistorico e atualize a lista.", "vermelho");
            return;
        }
        try {
            HistoricoGlobal h = stub.withDeadlineAfter(PRAZO_SEGUNDOS, TimeUnit.SECONDS)
                    .listar(Vazio.getDefaultInstance());
            log("Histórico global: total = " + h.getTotal() + " (últimos 10)", "azul");
            for (RegistroGlobal reg : h.getRegistrosList()) {
                log("      global #" + reg.getNumeroGlobal() + "  " + reg.getInstancia()
                        + " tarefa #" + reg.getIdTarefa() + "  " + reg.getDescricao(), "azul");
            }
        } catch (StatusRuntimeException e) {
            log("Histórico global: " + e.getStatus().getCode(), "vermelho");
        }
    }

    // a cada segundo: saúde e contadores de cada processo (o que os cartões do painel mostram)
    private void vigiar() {
        while (true) {
            try {
                Thread.sleep(1000);
            } catch (InterruptedException e) {
                return;
            }
            if (ouvintes.isEmpty()) continue;
            // lista vazia (ponte subiu antes dos servidores): pergunta de novo ao serviço de nomes
            if (servidores.isEmpty()) atualizarLista();
            boolean nomesOk;
            try {
                NomesServiceGrpc.newBlockingStub(canalNomes).withDeadlineAfter(700, TimeUnit.MILLISECONDS)
                        .listar(Vazio.getDefaultInstance());
                nomesOk = true;
            } catch (StatusRuntimeException e) {
                nomesOk = false;
            }
            StringBuilder srv = new StringBuilder("[");
            List<Servidor> atual = servidores;
            for (int i = 0; i < atual.size(); i++) {
                Servidor s = atual.get(i);
                String saude;
                try {
                    saude = s.health().withDeadlineAfter(700, TimeUnit.MILLISECONDS)
                            .check(HealthCheckRequest.newBuilder().setService("").build()).getStatus().toString();
                } catch (StatusRuntimeException e) {
                    saude = "FORA";
                }
                long total = -1;
                String ultima = "";
                try {
                    Estado e = s.stub().withDeadlineAfter(700, TimeUnit.MILLISECONDS)
                            .obterEstado(Vazio.getDefaultInstance());
                    total = e.getTotalProcessado();
                    if (e.getHistoricoCount() > 0) ultima = e.getHistorico(e.getHistoricoCount() - 1);
                } catch (StatusRuntimeException e) {
                    // fora do ar ou ocupado: mostra só a saúde
                }
                if (i > 0) srv.append(',');
                srv.append(json("id", s.inst().getId(), "porta", s.inst().getPorta(),
                        "saude", saude, "total", total, "ultima", ultima));
            }
            srv.append(']');
            String hist = "null";
            HistoricoServiceGrpc.HistoricoServiceBlockingStub h = historico;
            if (h != null) {
                try {
                    HistoricoGlobal g = h.withDeadlineAfter(700, TimeUnit.MILLISECONDS)
                            .listar(Vazio.getDefaultInstance());
                    String ult = "";
                    if (g.getRegistrosCount() > 0) {
                        RegistroGlobal r = g.getRegistros(g.getRegistrosCount() - 1);
                        ult = "global #" + r.getNumeroGlobal() + " (" + r.getInstancia() + ")";
                    }
                    hist = json("ok", true, "total", g.getTotal(), "ultima", ult);
                } catch (StatusRuntimeException e) {
                    hist = json("ok", false);
                }
            }
            emitir(json("tipo", "estado", "nomes", nomesOk, "servidores", new RawJson(srv.toString()),
                    "historico", new RawJson(hist)));
        }
    }
}
