package com.mycompany.clientecloudforge;

import java.awt.EventQueue;
import com.formdev.flatlaf.FlatLightLaf;

/**
 * Ponto de entrada do cliente: Run no projeto abre a tela.
 */
public class ClienteCloudForge {

    public static void main(String[] args) {
        // FlatLaf: visual plano e limpo (o mesmo da versão anterior)
        FlatLightLaf.setup();
        EventQueue.invokeLater(() -> new TelaCliente().setVisible(true));
    }
}
