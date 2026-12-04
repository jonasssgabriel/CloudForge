# Créditos de Áudio — Forja em Rodízio (`jogo/sons/`)

Todos os arquivos de som desta pasta estão sob licença **CC0 1.0 Universal (Domínio Público)**, sem exigência de atribuição para uso ou redistribuição (incluindo publicação estática no GitHub Pages), provenientes exclusivamente de **Kenney.nl** e **OpenGameArt (CC0)**.

- **Quantidade:** 7 efeitos curtos (6 `.ogg` + 1 `.mp3`)
- **Tamanho total:** **98.859 bytes (~96,5 KiB)** (limite do pacote: < 600 KB)

## Mapeamento por evento do jogo

| Arquivo | Evento no jogo | Formato | Duração aprox. | Tamanho | Arquivo original / Pacote | Autor | Fonte (URL) | Licença |
|---|---|---|---|---|---|---|---|---|
| `bigorna-acerto.ogg` | Acerto na bigorna (tarefa forjada com sucesso) | OGG Vorbis | ~236 ms | 6.804 B | `Audio/impactMetal_light_002.ogg` — *Impact Sounds* | Kenney | https://kenney.nl/assets/impact-sounds | CC0 1.0 (`http://creativecommons.org/publicdomain/zero/1.0/`) |
| `bigorna-combo.mp3` | Combo / subida de estágio (golpe pesado de bigorna) | MP3 | ~575 ms | 23.210 B | `blacksmithhammer.mp3` — *Blacksmith's Hammer* | VishwaJai | https://opengameart.org/content/blacksmiths-hammer | CC0 1.0 (`http://creativecommons.org/publicdomain/zero/1.0/`) |
| `erro-buzz.ogg` | Erro de despacho (servidor `NOT_SERVING` ou fora do rodízio) | OGG Vorbis | ~192 ms | 10.225 B | `Audio/error_007.ogg` — *Interface Sounds* | Kenney | https://kenney.nl/assets/interface-sounds | CC0 1.0 (`http://creativecommons.org/publicdomain/zero/1.0/`) |
| `erro-crack.ogg` | Deadline estourado (3 s expirados / tarefa perdida) | OGG Vorbis | ~241 ms | 7.403 B | `Audio/impactGlass_heavy_000.ogg` — *Impact Sounds* | Kenney | https://kenney.nl/assets/impact-sounds | CC0 1.0 (`http://creativecommons.org/publicdomain/zero/1.0/`) |
| `whoosh.ogg` | Tarefa enviada em voo para o servidor | OGG Vorbis | ~285 ms | 8.034 B | `sfx100v2_air_03.ogg` — *100 CC0 SFX #2* | rubberduck | https://opengameart.org/content/100-cc0-sfx-2 | CC0 1.0 (`http://creativecommons.org/publicdomain/zero/1.0/`) |
| `tick.ogg` | Alerta de deadline (< 1 s restante) | OGG Vorbis | ~55 ms | 5.031 B | `Audio/tick_004.ogg` — *Interface Sounds* | Kenney | https://kenney.nl/assets/interface-sounds | CC0 1.0 (`http://creativecommons.org/publicdomain/zero/1.0/`) |
| `game-over.ogg` | Fim de rodada (*Game Over*) | OGG Vorbis | ~1.587 ms | 38.152 B | `GameOver_1.ogg` — *Game Over Sound(Old School)* | den_yes | https://opengameart.org/content/game-over-soundold-school | CC0 1.0 (`http://creativecommons.org/publicdomain/zero/1.0/`) |

## Notas rápidas de integração no `jogo.js`

- Pré-carregue os arquivos via `fetch('sons/...')` + `audio.decodeAudioData()` após o primeiro gesto do usuário, conectando cada `AudioBufferSourceNode` ao `GainNode` existente (`mix`) para manter o controle de mudo já implementado.
- Em navegadores sem decodificação nativa de OGG Vorbis (ex.: Safari no macOS/iOS) ou quando aberto em `file://` sem servidor HTTP, mantenha o sintetizador WebAudio (ou `ZzFXMicro`) como fallback automático no `catch` do carregamento.
