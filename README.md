<div align="center">

<img src="docs/img/logo/horizontal-1200.png" alt="CloudForge" width="420">

# CloudForge · gRPC

Processamento distribuído em nuvem: duas instâncias do mesmo servidor, um serviço de nomes e um cliente que escolhe o servidor sozinho, em rodízio, só entre os saudáveis.

![Java](https://img.shields.io/badge/Java-17-ED8B00?style=flat-square&logo=openjdk&logoColor=white)
![gRPC](https://img.shields.io/badge/gRPC-1.75.0-4285F4?style=flat-square&logo=grpc&logoColor=white)
![Health Check](https://img.shields.io/badge/grpc.health.v1-Health-2EA44F?style=flat-square)
![NetBeans](https://img.shields.io/badge/Apache_NetBeans-IDE-1B6AC6?style=flat-square&logo=apache&logoColor=white)

<sub>Serviço distribuído com gRPC · Sistemas Paralelos e Distribuídos · Profª Madianita Bogo Marioti · CEULP/ULBRA, Palmas-TO</sub>

</div>

**[Ver o painel online](https://jonasssgabriel.github.io/CloudForge/painel.html)** · [slides](https://jonasssgabriel.github.io/CloudForge/apresentacao.html)

![Cliente do CloudForge fazendo o rodízio](docs/img/rodizio.png)

## A ideia

Vários clientes enviam tarefas (fatorial, soma e média, SHA-256) e elas são executadas por duas instâncias do mesmo servidor. Cada instância tem o próprio contador e o próprio histórico: cada servidor conta o que ele mesmo processou. Tudo roda em `localhost`, simulando a nuvem.

```
                 (1) registram                         (2) consulta a lista
ServidorCloudForge ───────────────> ServicoNomes <─────────────────── ClienteCloudForge
 srv-50051, srv-50052                 porta 50050                      (tela Swing)
        ^   │                              ^                                │
        │   │ (4) bônus: cada tarefa       │ registra                       │
        │   └──────────> ServicoHistorico ─┘                                │
        │                  porta 50060                                      │
        └──── (3) Health.Check e depois a tarefa, em rodízio, com deadline ─┘
```

| Processo | Projeto | O que guarda | O que faz |
|---|---|---|---|
| Serviço de nomes | `ServicoNomes` (50050) | mapa id → endereço | `Registrar`, `Desregistrar`, `Listar` |
| Instâncias do servidor | `ServidorCloudForge` (50051 e 50052) | contador e histórico, um de cada por instância | `ExecutarTarefa`, `ObterEstado` e o serviço padrão `Health` |
| Histórico global (bônus) | `ServicoHistorico` (50060) | lista com as tarefas de todas as instâncias | `Registrar`, `Listar` |
| Cliente | `ClienteCloudForge` (tela) | lista de servidores, canais e stubs | rodízio com Health Check, envio com deadline e tratamento de falhas |

| Papel | Quem faz |
|---|---|
| **Onde** estão os servidores | serviço de nomes |
| **Quais** estão saudáveis | Health Check (`grpc.health.v1.Health`) |
| **Para qual** vai cada tarefa | Round Robin feito à mão no cliente (sem `round_robin` pronto do gRPC) |

## Conceitos principais

| Conceito | O que significa aqui | No código |
|---|---|---|
| RPC com gRPC | o cliente chama um método de outro processo; o contrato fica no `.proto` | `cloudforge.proto`, `nomes.proto`, `historico.proto` |
| Stub e canal | o canal é a conexão com um endereço; o stub é o objeto usado para chamar os métodos | `TelaCliente.atualizarLista` |
| Descoberta de serviço | o cliente só conhece a porta 50050 e pergunta onde estão os servidores | `NomesService.Listar` |
| Health Check | antes de enviar, o cliente pergunta se a instância está `SERVING` (prazo de 2 s) | `TelaCliente.escolherServidor` |
| Round Robin | cada envio começa no servidor seguinte da lista | `TelaCliente.avancarIndice` |
| Deadline | o cliente espera no máximo 3 s pela tarefa | `TelaCliente.enviarTarefa` |
| Região crítica | só uma thread por vez numera e grava a tarefa | `CloudForgeServiceImpl.registrarTarefa` |
| Estado local e global | cada instância numera o que processou; o histórico numera o conjunto | `HistoricoServiceImpl.registrar` |

### O caminho de uma tarefa

1. O cliente avança o índice do rodízio.
2. Faz `Health.Check` no servidor da vez. Se ele não responder `SERVING`, testa o próximo, no máximo uma vez cada.
3. Chama `ExecutarTarefa` com deadline de 3 s.
4. O servidor confere se o cliente já desistiu, processa a entrada e só então numera a tarefa.
5. O servidor avisa o histórico global (prazo de 1 s) e responde com o resultado.

### Falhas

| Situação | O que o sistema faz |
|---|---|
| Instância `NOT_SERVING` ou fora do ar | o cliente pula para a próxima |
| Nenhuma instância saudável | o cliente avisa e não envia |
| Servidor demora mais de 3 s | o cliente recebe `DEADLINE_EXCEEDED` |
| Entrada inválida | o servidor devolve `INVALID_ARGUMENT` |
| Histórico global fora do ar | a tarefa é respondida e fica só no histórico local |

## Material de estudo

[`docs/CloudForge-Estudo.pdf`](docs/CloudForge-Estudo.pdf) explica todo o código e o porquê de cada decisão, com os prints dos testes.

A versão anterior do projeto (interface completa, antes do escopo de 27/11) está guardada no branch [`versao-anterior`](../../tree/versao-anterior) e na tag `v1-versao-anterior`.

## Apresentação e painel ao vivo

> **Online:** [jonasssgabriel.github.io/CloudForge](https://jonasssgabriel.github.io/CloudForge/) · [painel](https://jonasssgabriel.github.io/CloudForge/painel.html) · [slides](https://jonasssgabriel.github.io/CloudForge/apresentacao.html)

Tudo da apresentação de 04/12 está na pasta [`apresentacao/`](apresentacao). Nada nela altera os quatro projetos entregues.

![Painel ao vivo depois do teste Round Robin](docs/img/painel.png)

| Arquivo | O que é |
|---|---|
| `apresentacao.html` | 13 slides em HTML (1920×1080). ← → navega, **F** tela cheia, **M** menu, **P** abre o painel |
| `painel.html` | painel que mostra o rodízio acontecendo: mapa dos processos, uma bolinha para cada chamada gRPC, cartões das instâncias e a sequência 51, 52, 51... |
| `ponte/` | **PontePainel**: mais um cliente gRPC (mesma lógica de rodízio e Health Check do `TelaCliente`) que manda cada passo para o painel por SSE em `localhost:8090` |
| `iniciar-painel.bat` | compila e liga a ponte e abre o painel no navegador |

| Quem | Slides | Assunto |
|---|---|---|
| Jonas | 1 a 4 | a ideia, a arquitetura e os três papéis (onde, quais, para qual) |
| Lucas | 5 a 8 | Round Robin, código do rodízio, servidor (Health e região crítica), estado local × global |
| Luis | 9 a 12 | prazo, falhas, os 9 testes e o painel bônus |
| Todos | 13 | encerramento e perguntas |

### Dois modos do painel

| Modo | Quando | O que mostra |
|---|---|---|
| **AO VIVO** | com `ServicoNomes`, `ServicoHistorico` e os dois servidores rodando, abrir `iniciar-painel.bat` | chamadas gRPC reais; os comandos `health off`, `atraso 5000` etc. digitados no console aparecem no painel |
| **SIMULADO** | no GitHub Pages ou abrindo `painel.html` direto do disco | um modelo local com as mesmas regras (rodízio, Health, deadline de 3 s, números por instância e global), para estudar sem subir nada |

Os eventos reais chegam em milissegundos; o painel os coloca numa fila e mostra no ritmo escolhido (**Lento**, **Normal**, **Rápido**). A barra **TESTES** tem um botão para cada teste do enunciado (Registro, Descoberta, Round Robin, NOT_SERVING, Queda, Nenhum saudável, Deadline, Concorrência, Local × global), com a explicação e o lugar no código na lateral. **A** roda os 9 em sequência (Espaço pausa, → pula, Esc para); **S** volta aos slides.

## Pré-requisitos

- **Apache NetBeans** com **JDK 17 ou mais novo** (o `pom.xml` usa `maven.compiler.release` 17).
- Internet na primeira compilação, para o Maven baixar as bibliotecas.
- Portas **50050**, **50051**, **50052** e **50060** livres.

## Passo a passo no NetBeans

### 1. Baixar e abrir

```bash
git clone https://github.com/jonasssgabriel/CloudForge.git
```

Sem Git: **Code > Download ZIP** no GitHub. No NetBeans, **File > Open Project** e abra os quatro projetos: `ServicoNomes`, `ServicoHistorico`, `ServidorCloudForge` e `ClienteCloudForge`.

### 2. Compilar

Em **cada um** dos quatro: botão direito no projeto > **Clean and Build**, até aparecer `BUILD SUCCESS`. É aqui que as classes do `.proto` são geradas; antes disso o NetBeans mostra erros em vermelho.

### 3. Executar, nesta ordem

| Ordem | Onde clicar | O que aparece na saída |
|---|---|---|
| 1 | `ServicoNomes`: botão direito no projeto > **Run** | `[NOMES] servico de nomes no ar na porta 50050` |
| 2 | `ServicoHistorico`: botão direito no projeto > **Run** | `[HISTORICO] registrado no servico de nomes` |
| 3 | `Servidor50051.java`: botão direito no arquivo > **Run File** | `[srv-50051] historico global ligado` |
| 4 | `Servidor50052.java`: botão direito no arquivo > **Run File** | `[srv-50052] historico global ligado` |
| 5 | `ClienteCloudForge`: botão direito no projeto > **Run** | a tela abre com os painéis de srv-50051 e srv-50052 |

`Servidor50051.java` e `Servidor50052.java` ficam em `ServidorCloudForge > Source Packages > com.mycompany.servidorcloudforge`. O `ServicoHistorico` é opcional (bônus): sem ele, tudo funciona e só o histórico global fica desligado.

**Sem NetBeans:** rode `scripts\00-compilar-tudo.bat` uma vez e depois, cada um no seu terminal, `01-nomes.bat`, `02-historico.bat`, `03-servidor-50051.bat`, `04-servidor-50052.bat` e `05-cliente.bat`.

### 4. A tela

| Botão | O que faz |
|---|---|
| **Atualizar lista** | consulta o serviço de nomes de novo e recria os canais |
| **Enviar** | uma tarefa para o próximo servidor saudável do rodízio |
| **Alternar 6** | 6 envios, um após o outro: mostra o rodízio alternando |
| **Concorrência (20)** | 20 threads ao mesmo tempo (teste de concorrência) |
| **Ver estado** | total processado e as 5 últimas tarefas de cada servidor |
| **Ver histórico global** | as tarefas de todas as instâncias, com o número global (bônus) |
| **Limpar** | apaga a área de respostas |

| Tipo | Entrada | Resposta |
|---|---|---|
| `CALCULO` | `5` (de 0 a 1000) | `5! = 120` |
| `PROCESSAMENTO_DADOS` | `1,2,3` | `soma = 6.0 \| média = 2.0` |
| `HASH` | qualquer texto | SHA-256 em hexadecimal |

Cada resposta mostra quem atendeu: `Respondeu srv-50052 | tarefa #4 | global #13 | 5! = 120`.

### 5. Comandos no console do servidor

Digite na aba de saída do servidor, no NetBeans, e tecle Enter.

| Comando | Efeito |
|---|---|
| `health off` | marca a instância como `NOT_SERVING`: o cliente passa a pulá-la |
| `health on` | volta para `SERVING`: a instância volta ao rodízio |
| `atraso 5000` | cada tarefa espera 5 s antes de processar (testa o deadline de 3 s) |
| `atraso 0` | volta ao normal |

### 6. Encerrar

Feche a tela do cliente e clique no quadrado vermelho de cada aba de saída.

## Testes da demonstração

| Teste | Como mostrar | O que aparece |
|---|---|---|
| Registro | subir nomes, histórico e as duas instâncias | a saída do `ServicoNomes` mostra os registros |
| Descoberta | abrir o cliente | os painéis mostram srv-50051 e srv-50052, vindos do serviço de nomes |
| Round Robin | **Alternar 6** | alterna 50051, 50052, 50051, ... |
| NOT_SERVING | `health off` num servidor e **Alternar 6**; depois `health on` | `Pulou srv-50052: NOT_SERVING`; depois volta a alternar |
| Queda | parar uma instância (quadrado vermelho) e continuar enviando | `Pulou srv-50052: UNAVAILABLE`; tudo vai para a outra |
| Servidor que volta | rodar `Servidor50052.java` de novo e enviar | volta ao rodízio sozinho, com o contador em #1 |
| Nenhum saudável | parar uma e `health off` na outra | `Nenhum servidor disponível: todos fora do ar ou NOT_SERVING.` |
| Deadline | `atraso 5000` num servidor e enviar para ele | `DEADLINE_EXCEEDED`; o servidor descarta a tarefa |
| Concorrência | **Concorrência (20)** e **Ver estado** | nenhum número repetido nem pulado em cada instância |
| Estado local × global | **Ver estado** e **Ver histórico global** | as duas instâncias têm sua tarefa #1; o global numera tudo junto |

![Estado de cada instância e histórico global](docs/img/estado.png)

![Deadline, queda, nenhum saudável e histórico fora do ar](docs/img/falhas.png)

## Onde está cada coisa no código

| Requisito | Arquivo e método |
|---|---|
| Duas instâncias do mesmo servidor | `Servidor50051` e `Servidor50052` chamam `ServidorCloudForge.iniciar` |
| Registro no serviço de nomes | `ServidorCloudForge.iniciar`, passo 2 |
| Health Check no servidor | `ServidorCloudForge.iniciar`: `HealthStatusManager` e os comandos `health off/on` |
| Região crítica da instância | `CloudForgeServiceImpl.registrarTarefa` e `obterEstado` (`synchronized`); o cálculo fica fora |
| Deadline no servidor | `CloudForgeServiceImpl.executarTarefa`: `Context.current().isCancelled()` |
| Descoberta e canais criados uma vez | `TelaCliente.atualizarLista` |
| Lista do cliente sem condição de corrida | `TelaCliente`: `record Servidor` e `volatile List<Servidor> servidores`, trocada de uma vez |
| Round Robin | `TelaCliente.avancarIndice` (`synchronized`, só o índice), chamado uma vez por envio |
| Health Check antes de cada envio | `TelaCliente.escolherServidor` (fora do bloqueio) |
| Nenhum saudável | `TelaCliente.enviarTarefa`, quando `escolherServidor` devolve `null` |
| Tela que não trava | botões chamam o gRPC numa `new Thread`; `log` usa `SwingUtilities.invokeLater` |
| Tratamento de falha | `TelaCliente.mensagemDeErro` |
| Histórico global (bônus) | `HistoricoServiceImpl.registrar` e `CloudForgeServiceImpl.registrarNoGlobal` |

## Decisões

- **Só o avanço do índice é `synchronized`.** As threads do "Concorrência (20)" disputam o índice do rodízio. O `Health.Check` é chamada de rede e fica fora do bloqueio; dentro dele, os envios seriam atendidos um de cada vez.
- **A lista de servidores do cliente é trocada de uma vez.** `atualizarLista` monta uma lista nova e imutável e só depois troca a referência `volatile`. Quem já pegou a antiga continua com ela, sem ver nada pela metade.
- **Canais e stubs criados uma única vez**, em `atualizarLista`, e reaproveitados em todos os envios.
- **Servidor morto continua no serviço de nomes.** Ninguém chama `Desregistrar` (simulação local). Quem descobre que ele caiu é o Health Check, e quando ele volta o rodízio o usa de novo sozinho.
- **Histórico global num processo separado.** Cada instância tem memória própria; para existir uma lista só, ela precisa ficar fora delas. O número global é gerado pelo `ServicoHistorico`, por isso nunca se repete entre instâncias.
- **Se o histórico global cair, a tarefa não falha.** O servidor processa, responde e avisa no log que a tarefa ficou só no histórico local. Preferimos manter o serviço funcionando; o custo é o histórico global perder os registros desse período. Não há nova tentativa, então também não há registro duplicado.
- **JDK 17** nos quatro `pom.xml`, para compilar nas máquinas do laboratório (`record` e `HexFormat` existem desde o 17).

## Contrato gRPC

Cada projeto tem sua cópia dos `.proto` em `src/main/proto`, idênticas entre si.

| Arquivo | Serviço | Métodos |
|---|---|---|
| `nomes.proto` | `NomesService` | `Registrar`, `Desregistrar`, `Listar` |
| `cloudforge.proto` | `CloudForgeService` | `ExecutarTarefa`, `ObterEstado` |
| `historico.proto` | `HistoricoService` | `Registrar`, `Listar` |
| (biblioteca `grpc-services`) | `grpc.health.v1.Health` | `Check` |

## Problemas comuns

| Problema | Solução |
|---|---|
| Erros em vermelho no código | **Clean and Build** no projeto |
| `ERRO: ligue o servico de nomes primeiro` | execute o `ServicoNomes` antes |
| `Address already in use` | já existe um programa nessa porta; pare a execução anterior |
| Lista vazia na tela | suba os servidores e clique em **Atualizar lista** |
| `Serviço de histórico não encontrado` | rode o `ServicoHistorico` e clique em **Atualizar lista**; os servidores só ligam o histórico se ele subir antes deles |
| Reiniciei o serviço de nomes | reinicie também o histórico e os servidores, para registrarem de novo |

## Registro de prompts

O uso de IA está registrado em [PROMPTS.md](PROMPTS.md).
