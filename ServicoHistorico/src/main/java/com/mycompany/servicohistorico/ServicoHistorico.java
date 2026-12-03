package com.mycompany.servicohistorico;

import com.mycompany.cloudforge.Instancia;
import com.mycompany.cloudforge.NomesServiceGrpc;
import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.Server;
import io.grpc.ServerBuilder;
import io.grpc.StatusRuntimeException;
import java.util.concurrent.TimeUnit;

/**
 * Serviço de histórico global (bônus).
 * Ligue depois do ServicoNomes e antes dos servidores.
 */
public class ServicoHistorico {

    private static final int PORTA = 50060;

    public static void main(String[] args) throws Exception {
        // 1) sobe o servidor gRPC
        Server servidor = ServerBuilder.forPort(PORTA)
                .addService(new HistoricoServiceImpl())
                .build()
                .start();
        System.out.println("[HISTORICO] servico de historico no ar na porta " + PORTA);

        // 2) registra no serviço de nomes com o id "historico": é assim que os outros o encontram
        ManagedChannel canalNomes = ManagedChannelBuilder.forAddress("localhost", 50050)
                .usePlaintext()
                .build();
        Instancia eu = Instancia.newBuilder()
                .setId("historico").setHost("localhost").setPorta(PORTA).build();
        try {
            NomesServiceGrpc.newBlockingStub(canalNomes)
                    .withDeadlineAfter(3, TimeUnit.SECONDS)
                    .registrar(eu);
            System.out.println("[HISTORICO] registrado no servico de nomes");
        } catch (StatusRuntimeException e) {
            System.out.println("[HISTORICO] ERRO: ligue o servico de nomes primeiro. "
                    + e.getStatus().getCode());
            servidor.shutdownNow();
            return;
        } finally {
            canalNomes.shutdown();
        }
        servidor.awaitTermination();
    }
}
