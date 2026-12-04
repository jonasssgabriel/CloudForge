# Registro do uso de IA

**CloudForge** · Sistemas Paralelos e Distribuídos · 2026/2 · Jonas Gabriel, Lucas e Luis

Este registro descreve como ferramentas de IA apoiaram o desenvolvimento, conforme pedido no enunciado.

## Ferramentas

| Ferramenta | Uso |
|---|---|
| Claude Code | apoio na implementação, revisão de código e documentação |
| Codex | revisão independente do código e busca de condições de corrida |
| Antigravity | apoio na interface e no painel da apresentação |

## Método de trabalho

- O **enunciado da professora** e o documento de ajustes de 27/11 definiram o escopo; nenhum prompt passou por cima deles.
- O grupo definiu a arquitetura, as regras de concorrência e as decisões de projeto antes de pedir qualquer código.
- Todo trecho sugerido foi **lido, testado e ajustado** pelo grupo antes de entrar no projeto. O código segue o estilo das aulas (JFrame Form do NetBeans, `synchronized` curto, comentários em português), porque o grupo precisa defender cada linha.
- Nada foi considerado pronto sem o teste correspondente rodando com os processos reais.
- Uma segunda ferramenta revisou o que a primeira produziu, para reduzir erros.

## Etapas

| Etapa | Objetivo | Apoio da IA | Revisão e decisões do grupo |
|---|---|---|---|
| 1. Base do projeto (27/11) | serviço de nomes, servidor com estado por instância e cliente gRPC | estrutura dos projetos Maven, contrato `.proto` e scripts de execução | escolha das tarefas (fatorial, soma e média, SHA-256), instância caída permanece na lista de nomes |
| 2. Conformidade com o enunciado | conferir cada requisito com o código | leitura cruzada do PDF com os arquivos `.java` | tabela "Onde está cada coisa no código" do README, conferida abrindo cada método |
| 3. Revisão de concorrência | achar condições de corrida e falhas de borda | auditoria independente do código e casos de teste | correções pequenas e comentadas; nada que já funcionava foi reescrito |
| 4. Ajustes de 27/11 (03/12) | aplicar o documento da professora | apoio na implementação dos itens 4.1 a 4.3, seção 5 e bônus da seção 6 | lista do cliente trocada de uma vez (`volatile`), chamadas em thread separada, histórico fora do ar não derruba a tarefa, `Semaphore` opcional não feito |
| 5. Testes da seção 7 | executar os testes do enunciado | apoio para automatizar a execução e registrar as saídas | conferência dos resultados: rodízio, NOT_SERVING, queda e volta, nenhum saudável, deadline, 20 envios simultâneos e histórico global |
| 6. Apresentação (04/12) | slides e painel de demonstração | apoio no layout dos slides e no painel web | conteúdo, divisão entre os três e trechos de código escolhidos pelo grupo; o painel não altera o projeto entregue |

## Decisões do grupo

- Só o avanço do índice do rodízio é `synchronized`; o `Health.Check` fica fora do bloqueio.
- Canais e stubs criados uma única vez, em `atualizarLista`.
- `health off` / `health on` no console do servidor para simular NOT_SERVING.
- Prazos de 3 s para a tarefa e 2 s para o Health Check.
- Se o `ServicoHistorico` cair, a tarefa responde normalmente e fica só no histórico local, sem nova tentativa (para não duplicar).

## Referências

- Enunciado: Aula 13, Trabalho gRPC client-side load balancing, e o documento "CloudForge: arquitetura, ajustes e próximos passos" (27/11).
- Health Checking: https://grpc.io/docs/guides/health-checking/
- Load Balancing: https://grpc.io/docs/guides/load-balancing/
- Deadlines: https://grpc.io/docs/guides/deadlines/
- Cancelamento: https://grpc.io/docs/guides/cancellation/
- Códigos de status: https://grpc.io/docs/guides/status-codes/
