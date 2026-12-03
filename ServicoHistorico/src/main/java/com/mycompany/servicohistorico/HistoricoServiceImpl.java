package com.mycompany.servicohistorico;

import com.mycompany.cloudforge.HistoricoGlobal;
import com.mycompany.cloudforge.HistoricoServiceGrpc;
import com.mycompany.cloudforge.RegistroGlobal;
import com.mycompany.cloudforge.Vazio;
import io.grpc.stub.StreamObserver;
import java.util.ArrayList;
import java.util.List;

/**
 * Histórico global (bônus): as tarefas de TODAS as instâncias ficam numa lista só.
 * A lista existe uma vez só porque fica neste processo, fora das instâncias.
 */
public class HistoricoServiceImpl extends HistoricoServiceGrpc.HistoricoServiceImplBase {

    // recurso compartilhado entre as threads deste processo: todo acesso é synchronized
    private long proximoNumeroGlobal = 1;
    private final List<RegistroGlobal> registros = new ArrayList<>();

    // chamado por uma instância depois de processar uma tarefa
    @Override
    public synchronized void registrar(RegistroGlobal req, StreamObserver<RegistroGlobal> resposta) {
        // o número global é gerado aqui, e não nas instâncias: assim nunca se repete
        RegistroGlobal registro = req.toBuilder()
                .setNumeroGlobal(proximoNumeroGlobal++)
                .build();
        registros.add(registro);
        System.out.println("[HISTORICO] global #" + registro.getNumeroGlobal() + " = "
                + registro.getInstancia() + " tarefa #" + registro.getIdTarefa() + " " + registro.getDescricao());
        resposta.onNext(registro);
        resposta.onCompleted();
    }

    // chamado pelo cliente (botão Ver histórico global)
    @Override
    public synchronized void listar(Vazio req, StreamObserver<HistoricoGlobal> resposta) {
        // manda só os 10 últimos
        int inicio = Math.max(0, registros.size() - 10);
        HistoricoGlobal historico = HistoricoGlobal.newBuilder()
                .setTotal(registros.size())
                .addAllRegistros(registros.subList(inicio, registros.size()))
                .build();
        resposta.onNext(historico);
        resposta.onCompleted();
    }
}
