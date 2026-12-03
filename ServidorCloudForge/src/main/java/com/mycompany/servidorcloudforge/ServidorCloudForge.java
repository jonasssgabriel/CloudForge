package com.mycompany.servidorcloudforge;

import com.mycompany.cloudforge.HistoricoServiceGrpc;
import com.mycompany.cloudforge.Instancia;
import com.mycompany.cloudforge.NomesServiceGrpc;
import com.mycompany.cloudforge.Vazio;
import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.Server;
import io.grpc.ServerBuilder;
import io.grpc.StatusRuntimeException;
import io.grpc.health.v1.HealthCheckResponse.ServingStatus;
import io.grpc.protobuf.services.HealthStatusManager;
import java.util.Scanner;
import java.util.concurrent.TimeUnit;

/**
 * Sobe uma instância do servidor e registra no serviço de nomes.
 */
public class ServidorCloudForge {

    public static void iniciar(int porta) throws Exception {
        String id = "srv-" + porta;

        // 1) sobe o servidor gRPC na porta informada
        CloudForgeServiceImpl servico = new CloudForgeServiceImpl(id);
        // serviço padrão de saúde do gRPC (grpc.health.v1.Health): o cliente pergunta antes de cada envio
        HealthStatusManager health = new HealthStatusManager();
        Server servidor = ServerBuilder.forPort(porta)
                .addService(servico)
                .addService(health.getHealthService())
                .build()
                .start();
        health.setStatus("", ServingStatus.SERVING);   // "" = o servidor inteiro
        System.out.println("[" + id + "] servidor no ar na porta " + porta);

        // 2) avisa o serviço de nomes onde esta instância está
        ManagedChannel canalNomes = ManagedChannelBuilder.forAddress("localhost", 50050)
                .usePlaintext()   // sem TLS: só no laboratório
                .build();
        Instancia eu = Instancia.newBuilder()
                .setId(id).setHost("localhost").setPorta(porta).build();
        try {
            NomesServiceGrpc.newBlockingStub(canalNomes)
                    .withDeadlineAfter(3, TimeUnit.SECONDS)
                    .registrar(eu);
            System.out.println("[" + id + "] registrado no servico de nomes");

            // bônus: procura o serviço de histórico global na mesma lista do serviço de nomes
            for (Instancia inst : NomesServiceGrpc.newBlockingStub(canalNomes)
                    .withDeadlineAfter(3, TimeUnit.SECONDS)
                    .listar(Vazio.getDefaultInstance())
                    .getInstanciasList()) {
                if (inst.getId().equals("historico")) {
                    ManagedChannel canalHistorico = ManagedChannelBuilder
                            .forAddress(inst.getHost(), inst.getPorta())
                            .usePlaintext()
                            .build();
                    servico.setHistorico(HistoricoServiceGrpc.newBlockingStub(canalHistorico));
                    System.out.println("[" + id + "] historico global ligado (" + inst.getHost() + ":" + inst.getPorta() + ")");
                }
            }
        } catch (StatusRuntimeException e) {
            System.out.println("[" + id + "] ERRO: ligue o servico de nomes primeiro. "
                    + e.getStatus().getCode());
            servidor.shutdownNow();
            return;
        } finally {
            canalNomes.shutdown();
        }

        // 3) lê comandos digitados no console: health off/on e atraso (para testar o deadline)
        System.out.println("Comandos: health off | health on | atraso 5000 | atraso 0");
        Scanner teclado = new Scanner(System.in);
        while (teclado.hasNextLine()) {
            String[] comando = teclado.nextLine().trim().split(" ");
            if (comando.length == 2 && comando[0].equals("health") && comando[1].equals("off")) {
                health.setStatus("", ServingStatus.NOT_SERVING);
                System.out.println("[" + id + "] health = NOT_SERVING (o cliente vai pular esta instancia)");
            } else if (comando.length == 2 && comando[0].equals("health") && comando[1].equals("on")) {
                health.setStatus("", ServingStatus.SERVING);
                System.out.println("[" + id + "] health = SERVING (volta ao rodizio)");
            } else if (comando.length == 2 && comando[0].equals("atraso") && comando[1].matches("\\d{1,6}")) {
                servico.setAtrasoMs(Long.parseLong(comando[1]));
                System.out.println("[" + id + "] atraso = " + comando[1] + " ms");
            } else {
                System.out.println("comando invalido");
            }
        }
        servidor.awaitTermination();
    }
}
