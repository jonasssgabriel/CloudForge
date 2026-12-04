/* CloudForge — Painel ao vivo (Bônus da apresentação)
 *
 * Conecta por SSE em /api/eventos (PontePainel.java) e dispara ações via
 * POST /api/acao. Eventos reais entram numa fila de reprodução cadenciada
 * para que cada viagem de ponto possa ser explicada em sala. Sem a ponte
 * (ou em file://), alterna para o modo SIMULADO com o mesmo formato de eventos.
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var COR = {
    indigo: "#4F5FD6",
    indigoClaro: "#8E9AF5",
    indigoEscuro: "#2B3485",
    verde: "#2FD675",
    ambar: "#D9A23A",
    vermelho: "#E5533D",
    azul: "#639BFF",
    cinza: "#9A988F",
    papel: "#ECE9E1",
    ink: "#111214"
  };

  var ENTRADA_PADRAO = {
    CALCULO: "5",
    PROCESSAMENTO_DADOS: "1,2,3",
    HASH: "cloudforge"
  };

  // Ritmos de reprodução: Lento (padrão, ~1,2–1,5 s por trecho), Normal, Rápido
  var VELOCIDADES = {
    lento: {
      health: 1250,
      tarefa: 1380,
      hist: 1200,
      lista: 1150,
      pausaHealth: 420,
      pausaPedido: 520,
      concDot: 860,
      concHealth: 620,
      concStagger: 125,
      leituraAuto: 2200
    },
    normal: {
      health: 680,
      tarefa: 760,
      hist: 660,
      lista: 650,
      pausaHealth: 200,
      pausaPedido: 240,
      concDot: 520,
      concHealth: 380,
      concStagger: 70,
      leituraAuto: 1250
    },
    rapido: {
      health: 280,
      tarefa: 320,
      hist: 280,
      lista: 280,
      pausaHealth: 75,
      pausaPedido: 90,
      concDot: 280,
      concHealth: 200,
      concStagger: 32,
      leituraAuto: 650
    }
  };

  var velocidadeAtual = "lento";
  function vel() { return VELOCIDADES[velocidadeAtual]; }

  var MAX_LOGS = 80;
  var MAX_CHIPS_TIRA = 9;

  function $(id) { return document.getElementById(id); }

  function svgEl(tag, attrs, pai) {
    var e = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    }
    if (pai) pai.appendChild(e);
    return e;
  }

  // Preferência do sistema por menos movimento
  var mqReduzido = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var reduzirMovimento = !!mqReduzido.matches;
  if (mqReduzido.addEventListener) {
    mqReduzido.addEventListener("change", function (ev) { reduzirMovimento = ev.matches; });
  }

  // ============================================================== ESCALA PALCO
  function ajustarPalco() {
    var palco = $("palco");
    var escala = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    var x = Math.max(0, (window.innerWidth - 1920 * escala) / 2);
    var y = Math.max(0, (window.innerHeight - 1080 * escala) / 2);
    palco.style.transform = "scale(" + escala + ")";
    palco.style.left = x + "px";
    palco.style.top = y + "px";
  }
  window.addEventListener("resize", ajustarPalco);
  ajustarPalco();

  // =============================================================== MAPA EM SVG
  // Coordenadas exatas para o palco 1920x1080 (área .mapa = 1440x858):
  //   ServicoNomes:     x 432..1052, y  20..136
  //   Cliente:          x  34..376,  y 266..724
  //   srv-0 (50051):    x 560..1024, y 196..478
  //   srv-1 (50052):    x 560..1024, y 512..794
  //   ServicoHistorico: x 1138..1406, y 314..676
  var FIOS_DEF = {
    "reg-srv":    { d: "M 792 196 V 138",                   seta: true,  sec: false },
    "reg-hist":   { d: "M 1272 314 V 78 H 1054",            seta: true,  sec: true  },
    "cli-nomes":  { d: "M 205 266 V 78 H 430",              seta: true,  sec: false },
    "nomes-cli":  { d: "M 430 78 H 205 V 264",              seta: false, sec: false, oculto: true },
    "cli-srv-0":  { d: "M 376 324 H 558",                   seta: true,  sec: false },
    "srv-0-cli":  { d: "M 560 354 H 378",                   seta: true,  sec: false },
    "cli-srv-1":  { d: "M 376 640 H 558",                   seta: true,  sec: false },
    "srv-1-cli":  { d: "M 560 670 H 378",                   seta: true,  sec: false },
    "srv-0-hist": { d: "M 1024 388 H 1081 V 448 H 1136",    seta: true,  sec: false },
    "srv-1-hist": { d: "M 1024 602 H 1081 V 542 H 1136",    seta: true,  sec: false },
    "cli-hist":   { d: "M 205 724 V 830 H 1272 V 678",      seta: true,  sec: true  }
  };

  var fiosEl = {};
  var fiosComprimento = {};
  var camadaPacotes = $("svg-pacotes");

  function desenharSelo(pai, num, cx, cy, rotulo, lx, ly, anchor) {
    var w = Math.max(54, rotulo.length * 8.2 + 14);
    var rx = anchor === "start" ? lx - 6 : lx - w / 2;
    svgEl("rect", {
      x: rx, y: ly - 10, width: w, height: 20, "class": "edge-badge-lbl-bg"
    }, pai);
    var txt = svgEl("text", {
      x: lx, y: ly + 4, "text-anchor": anchor || "middle", "class": "edge-badge-lbl"
    }, pai);
    txt.textContent = rotulo;

    svgEl("circle", { cx: cx, cy: cy, r: 15, "class": "edge-badge-circ" }, pai);
    var n = svgEl("text", { x: cx, y: cy, "class": "edge-badge-num" }, pai);
    n.textContent = String(num);
  }

  function montarMapaSvg() {
    var base = $("svg-fios");
    var defs = svgEl("defs", {}, base);
    var ponta = svgEl("marker", {
      id: "seta-base", viewBox: "0 0 10 10", refX: 8, refY: 5,
      markerWidth: 6, markerHeight: 6, orient: "auto"
    }, defs);
    svgEl("path", { d: "M 0 1 L 9 5 L 0 9 z", "class": "seta-base" }, ponta);

    // Guias sutis ligando o selo 3 às duas faixas cliente <-> servidores
    svgEl("path", {
      d: "M 468 370 V 456 M 468 560 V 624",
      stroke: "#26292E", "stroke-width": 1.5, "stroke-dasharray": "3 5", fill: "none"
    }, base);

    Object.keys(FIOS_DEF).forEach(function (id) {
      var def = FIOS_DEF[id];
      var attrs = {
        d: def.d,
        "class": "fio" + (def.sec ? " secundario" : "")
      };
      if (def.seta) attrs["marker-end"] = "url(#seta-base)";
      if (def.oculto) attrs.opacity = "0";
      var path = svgEl("path", attrs, base);
      fiosEl[id] = path;
      fiosComprimento[id] = path.getTotalLength();
    });

    svgEl("rect", { x: 696, y: 818, width: 192, height: 22, "class": "edge-badge-lbl-bg" }, base);
    var lblGlobal = svgEl("text", { x: 792, y: 833, "text-anchor": "middle", "class": "edge-sub-lbl" }, base);
    lblGlobal.textContent = "Listar histórico global";

    // Os 4 selos numerados nas arestas (índigo do logo)
    desenharSelo(base, 1, 792, 166, "registro", 816, 166, "start");
    desenharSelo(base, 2, 304, 78, "lista", 304, 108, "middle");
    desenharSelo(base, 3, 468, 476, "health + tarefa", 468, 508, "middle");
    desenharSelo(base, 4, 1081, 480, "histórico", 1081, 513, "middle");

    svgEl("rect", { x: 396, y: 520, width: 144, height: 34, "class": "edge-badge-lbl-bg" }, base);
    var subDir1 = svgEl("text", { x: 468, y: 533, "text-anchor": "middle", "class": "edge-sub-lbl" }, base);
    subDir1.textContent = "ida: health · envio";
    var subDir2 = svgEl("text", { x: 468, y: 548, "text-anchor": "middle", "class": "edge-sub-lbl" }, base);
    subDir2.textContent = "volta: resp · erro";
  }
  montarMapaSvg();

  // ====================================================== MOTOR DE ANIMAÇÃO rAF
  var particulas = [];
  var rafId = null;
  var pistaCont = {};
  var DESLOCAMENTOS = [0, -6, 6, -12, 12, -3, 3, -9, 9];

  function acenderFio(id, cor, ms) {
    var f = fiosEl[id];
    if (!f || FIOS_DEF[id].oculto) return;
    f.style.setProperty("--cor-fio", cor);
    f.dataset.usos = String((+f.dataset.usos || 0) + 1);
    f.classList.add("vivo");
    setTimeout(function () {
      var u = (+f.dataset.usos || 1) - 1;
      f.dataset.usos = String(Math.max(0, u));
      if (u <= 0) f.classList.remove("vivo");
    }, ms);
  }

  function ativarNo(el, corNome, ms) {
    if (!el) return;
    var cls = "pulso-" + corNome;
    el.classList.remove("pulso-verde", "pulso-indigo", "pulso-ambar", "pulso-vermelho", "pulso-azul");
    el.classList.add(cls);
    clearTimeout(el._pulsoTimer);
    el._pulsoTimer = setTimeout(function () {
      el.classList.remove(cls);
    }, ms || 520);
  }

  function contarNoFio(id) {
    var n = 0;
    for (var i = 0; i < particulas.length; i++) {
      if (particulas[i].fioId === id) n++;
    }
    return n;
  }

  function limparParticulas() {
    for (var i = 0; i < particulas.length; i++) {
      if (particulas[i].g) particulas[i].g.remove();
      if (particulas[i].resolver) particulas[i].resolver(false);
    }
    particulas = [];
    Object.keys(fiosEl).forEach(function (k) {
      fiosEl[k].dataset.usos = "0";
      fiosEl[k].classList.remove("vivo");
    });
  }

  /* Dispara um ponto no fio e devolve Promise resolvida na chegada. */
  function viajarPonto(opts) {
    var fioId = opts.fio;
    var path = fiosEl[fioId];
    if (!path) return Promise.resolve(true);
    var cor = opts.cor || COR.indigo;
    var dur = opts.dur || 1250;
    var r = opts.r || 6.5;

    if (reduzirMovimento) {
      acenderFio(fioId, cor, 340);
      return new Promise(function (resolve) {
        setTimeout(function () {
          if (opts.aoChegar) opts.aoChegar();
          resolve(true);
        }, Math.min(280, dur));
      });
    }

    var noMesmoFio = contarNoFio(fioId);
    if (particulas.length > 96) {
      var antigo = particulas.shift();
      if (antigo && antigo.g) antigo.g.remove();
      if (antigo && antigo.resolver) antigo.resolver(true);
    }

    acenderFio(fioId, cor, dur + 40);

    var idxDesl = (pistaCont[fioId] = ((pistaCont[fioId] || 0) + 1) % DESLOCAMENTOS.length);
    var offset = noMesmoFio > 0 ? DESLOCAMENTOS[idxDesl] : 0;

    var g = svgEl("g", { "class": "ponto-voo" }, camadaPacotes);
    if (opts.oco) {
      svgEl("circle", {
        r: r, fill: COR.ink, stroke: cor, "stroke-width": 2.4
      }, g);
    } else {
      svgEl("circle", {
        r: r, fill: cor, stroke: COR.ink, "stroke-width": 1.8
      }, g);
    }

    var mostrarRotulo = opts.rotulo && (opts.sempreRotulo || noMesmoFio <= 3);
    var rotuloGrupo = null;
    var rotuloMeiaLarg = 0;
    if (mostrarRotulo) {
      var texto = String(opts.rotulo);
      var rw = Math.max(40, texto.length * 7.2 + 12);
      rotuloMeiaLarg = rw / 2;
      var ry = opts.rotuloAbaixo ? 18 : -19;
      rotuloGrupo = svgEl("g", {}, g);
      svgEl("rect", {
        x: -rw / 2, y: ry - 9, width: rw, height: 18,
        "class": "ponto-rotulo-bg",
        stroke: cor
      }, rotuloGrupo);
      var t = svgEl("text", { x: 0, y: ry, "class": "ponto-rotulo-txt" }, rotuloGrupo);
      t.setAttribute("fill", cor);
      t.textContent = texto;
    }

    var p0 = path.getPointAtLength(0);
    g.setAttribute("transform", "translate(" + p0.x + "," + (p0.y + offset) + ")");

    return new Promise(function (resolve) {
      var feito = false;
      function concluir(ok) {
        if (feito) return;
        feito = true;
        if (g.parentNode) g.remove();
        if (ok && opts.aoChegar) opts.aoChegar();
        resolve(ok);
      }

      var item = {
        fioId: fioId,
        path: path,
        len: fiosComprimento[fioId] || path.getTotalLength(),
        g: g,
        rotuloGrupo: rotuloGrupo,
        rotuloMeiaLarg: rotuloMeiaLarg,
        inicio: performance.now(),
        dur: dur,
        offset: offset,
        resolver: concluir
      };
      particulas.push(item);

      // Garantia de término mesmo com a aba em segundo plano
      setTimeout(function () {
        if (!feito) {
          var idx = particulas.indexOf(item);
          if (idx >= 0) particulas.splice(idx, 1);
          concluir(true);
        }
      }, dur + 90);

      if (!rafId) rafId = requestAnimationFrame(passoAnimacao);
    });
  }

  function passoAnimacao(agora) {
    rafId = null;
    for (var i = particulas.length - 1; i >= 0; i--) {
      var p = particulas[i];
      var frac = (agora - p.inicio) / p.dur;
      if (frac >= 1) {
        particulas.splice(i, 1);
        p.resolver(true);
        continue;
      }
      var s = frac < 0.5 ? 2 * frac * frac : 1 - Math.pow(-2 * frac + 2, 2) / 2;
      var pt = p.path.getPointAtLength(s * p.len);
      var naPistaSrv = p.fioId.indexOf("srv-") >= 0 && p.fioId.indexOf("hist") < 0;
      var oy = naPistaSrv ? p.offset : 0;
      p.g.setAttribute("transform", "translate(" + pt.x.toFixed(1) + "," + (pt.y + oy).toFixed(1) + ")");
      if (p.rotuloGrupo && naPistaSrv) {
        var minX = 382 + p.rotuloMeiaLarg;
        var maxX = 554 - p.rotuloMeiaLarg;
        var clampedX = Math.max(minX, Math.min(maxX, pt.x));
        var dx = clampedX - pt.x;
        p.rotuloGrupo.setAttribute("transform", "translate(" + dx.toFixed(1) + ",0)");
      }
    }
    if (particulas.length > 0) {
      rafId = requestAnimationFrame(passoAnimacao);
    }
  }

  // ======================================================== ESTADO DA INTERFACE
  var modo = "conectando"; // "vivo" | "simulado"
  var servidoresLista = ["srv-50051", "srv-50052"];
  var slots = [
    { id: "srv-50051", porta: 50051, saude: "AGUARDANDO", total: 0, ultima: "", detalhe: "aguardando requisição", numeros: [], ultimoTotalVisto: 0 },
    { id: "srv-50052", porta: 50052, saude: "AGUARDANDO", total: 0, ultima: "", detalhe: "aguardando requisição", numeros: [], ultimoTotalVisto: 0 }
  ];
  var histUI = { ok: true, presente: true, total: 0, ultima: "" };
  var proximoIndice = 0;
  var ultimoEstadoRecebido = null;
  var ouvintesEstado = [];

  var contadores = { enviadas: 0, respondidas: 0, puladas: 0, falhas: 0 };
  var pedidosContados = {};
  var tarefaPorPedido = {};
  var totalLinhasLog = 0;

  var syncFlashAte = 0;
  var syncFlashTimer = null;
  var nenhumFlashTimer = null;

  function slotDeServidor(id) {
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].id === id) return i;
    }
    return -1;
  }

  function atualizarContadoresUI() {
    $("cnt-enviadas").textContent = String(contadores.enviadas);
    $("cnt-respondidas").textContent = String(contadores.respondidas);
    $("cnt-puladas").textContent = String(contadores.puladas);
    $("cnt-falhas").textContent = String(contadores.falhas);
  }

  function atualizarPonteiroRodizio() {
    var alvo = servidoresLista[proximoIndice] || (slots[proximoIndice] && slots[proximoIndice].id) || "—";
    $("rr-proximo").textContent = alvo;
    var els = $("rr-slots").querySelectorAll(".rr-slot");
    for (var i = 0; i < els.length; i++) {
      var nome = servidoresLista[i] || slots[i].id;
      els[i].querySelector("span").textContent = nome;
      els[i].classList.toggle("ativo", i === proximoIndice);
    }
  }

  function piscarSyncChip() {
    var chip = $("sync-chip");
    syncFlashAte = Date.now() + 420;
    chip.classList.add("flash");
    if (!syncFlashTimer) {
      syncFlashTimer = setInterval(function () {
        if (Date.now() >= syncFlashAte) {
          chip.classList.remove("flash");
          clearInterval(syncFlashTimer);
          syncFlashTimer = null;
        }
      }, 80);
    }
  }

  function piscarClienteErro() {
    var cli = $("no-cliente");
    cli.classList.add("nenhum-erro");
    clearTimeout(nenhumFlashTimer);
    nenhumFlashTimer = setTimeout(function () {
      cli.classList.remove("nenhum-erro");
    }, 950);
  }

  function definirUltimoCliente(texto, cor) {
    var box = $("cliente-ultimo");
    box.dataset.cor = cor || "";
    $("cliente-ultimo-txt").textContent = texto;
  }

  function renderizarTira(idx) {
    var slot = slots[idx];
    var tira = $("srv-" + idx + "-tira");
    if (!slot.numeros.length) {
      tira.innerHTML = '<span class="tira-vazia">sem tarefas nesta sessão</span>';
      return;
    }
    var recorte = slot.numeros.slice(-MAX_CHIPS_TIRA);
    var frag = document.createDocumentFragment();
    if (slot.numeros.length > MAX_CHIPS_TIRA) {
      var retic = document.createElement("span");
      retic.className = "tira-vazia";
      retic.textContent = "…";
      frag.appendChild(retic);
    }
    for (var i = 0; i < recorte.length; i++) {
      var chip = document.createElement("span");
      chip.className = "num-chip" + (i === recorte.length - 1 ? " novo" : "");
      chip.textContent = "#" + recorte[i];
      frag.appendChild(chip);
    }
    tira.textContent = "";
    tira.appendChild(frag);
  }

  function renderizarSlot(idx) {
    var slot = slots[idx];
    var card = $("no-srv-" + idx);
    card.dataset.srvId = slot.id;
    card.dataset.saude = slot.saude;
    $("srv-" + idx + "-nome").textContent = slot.id;
    $("srv-" + idx + "-loc").textContent = "INSTÂNCIA gRPC · :" + slot.porta;

    var tagSaude = $("srv-" + idx + "-saude");
    tagSaude.dataset.estado = slot.saude;
    tagSaude.textContent = slot.saude === "FORA" ? "FORA DO AR" : (slot.saude === "AGUARDANDO" ? "aguardando…" : slot.saude);

    $("srv-" + idx + "-total").textContent = slot.total >= 0 ? String(slot.total) : "—";

    var ultEl = $("srv-" + idx + "-ultima");
    if (slot.saude === "FORA") {
      ultEl.textContent = "sem resposta (UNAVAILABLE)";
      $("srv-" + idx + "-detalhe").textContent = "instância fora do ar";
    } else {
      ultEl.textContent = slot.ultima || "nenhuma ainda";
      $("srv-" + idx + "-detalhe").textContent = slot.detalhe;
    }
  }

  function renderizarNomes(ok, idsServidores, temHistorico) {
    var card = $("no-nomes");
    card.dataset.ok = String(!!ok);
    var tag = $("nomes-status");
    tag.dataset.estado = ok ? "SERVING" : "FORA";
    tag.textContent = ok ? "NO AR" : "FORA DO AR";

    var chips = $("nomes-chips");
    chips.textContent = "";
    var lista = (idsServidores && idsServidores.length) ? idsServidores : servidoresLista;
    lista.forEach(function (id) {
      var sp = document.createElement("span");
      sp.className = "chip-inst" + (ok ? "" : " inativo");
      sp.textContent = id;
      chips.appendChild(sp);
    });
    var chHist = document.createElement("span");
    chHist.className = "chip-inst bonus" + (ok && temHistorico ? "" : " inativo");
    chHist.textContent = "historico";
    chips.appendChild(chHist);
  }

  function renderizarHistorico(hist) {
    var card = $("no-historico");
    var tag = $("hist-status");
    if (hist === null || hist === undefined) {
      histUI.presente = false;
      histUI.ok = false;
      card.dataset.estado = "DESLIGADO";
      tag.dataset.estado = "DESLIGADO";
      tag.textContent = "DESLIGADO";
      $("hist-total").textContent = "—";
      $("hist-ultima").textContent = "não registrado no serviço de nomes";
      return;
    }
    histUI.presente = true;
    histUI.ok = !!hist.ok;
    if (!hist.ok) {
      card.dataset.estado = "FORA";
      tag.dataset.estado = "FORA";
      tag.textContent = "FORA DO AR";
      $("hist-total").textContent = "—";
      $("hist-ultima").textContent = "indisponível (tarefa segue no local)";
      return;
    }
    histUI.total = typeof hist.total === "number" ? hist.total : histUI.total;
    histUI.ultima = hist.ultima || histUI.ultima;
    card.dataset.estado = "SERVING";
    tag.dataset.estado = "SERVING";
    tag.textContent = "NO AR";
    $("hist-total").textContent = String(histUI.total);
    $("hist-ultima").textContent = histUI.ultima || "nenhum ainda";
  }

  function aplicarEstado(ev, incluirTotais) {
    if (!ev) return;
    var listaEst = Array.isArray(ev.servidores) ? ev.servidores : [];
    var ids = listaEst.map(function (s) { return s.id; });
    if (ids.length) servidoresLista = ids;

    renderizarNomes(ev.nomes !== false, servidoresLista, ev.historico !== null && ev.historico !== undefined);

    for (var j = 0; j < Math.min(2, listaEst.length); j++) {
      var s = listaEst[j];
      var slot = slots[j];
      var mudouId = slot.id !== s.id;
      slot.id = s.id;
      slot.porta = s.porta || (j === 0 ? 50051 : 50052);
      slot.saude = s.saude || "FORA";

      if (incluirTotais) {
        if (mudouId || (s.total >= 0 && s.total < slot.ultimoTotalVisto)) {
          slot.numeros = [];
          slot.detalhe = s.total === 0 ? "instância reiniciada (#1 no próximo)" : "aguardando requisição";
          renderizarTira(j);
        }
        if (s.total >= 0) {
          slot.total = s.total;
          slot.ultimoTotalVisto = s.total;
        } else if (slot.saude === "FORA") {
          slot.total = -1;
        }
        if (s.ultima) {
          slot.ultima = s.ultima;
        } else if (s.total === 0) {
          slot.ultima = "";
        }
      } else if (slot.saude === "FORA") {
        slot.total = -1;
      }

      renderizarSlot(j);
    }

    if (incluirTotais) {
      renderizarHistorico(ev.historico);
    } else if (ev.historico === null || (ev.historico && !ev.historico.ok)) {
      renderizarHistorico(ev.historico);
    }
    atualizarPonteiroRodizio();
  }

  function atualizarModoUI(novoModo) {
    modo = novoModo;
    var pill = $("modo-pill");
    var txt = $("modo-texto");
    pill.dataset.modo = novoModo;
    if (novoModo === "vivo") {
      txt.textContent = "AO VIVO";
      $("cliente-origem").textContent = "PontePainel";
      $("cenarios-dica").textContent = "Clique em um cenário para ver o comando do console no NetBeans";
      $("btn-normalizar").hidden = true;
      atualizarBotoesCenario();
    } else if (novoModo === "simulado") {
      txt.textContent = "SIMULADO";
      $("cliente-origem").textContent = "Simulador JS";
      $("cenarios-dica").textContent = "Clique em um cenário para alternar o estado simulado";
      atualizarBotoesCenario();
    } else {
      txt.textContent = "CONECTANDO";
    }
  }

  // =============================================================== LOG SWING
  function formatarHora() {
    var d = new Date();
    var hh = String(d.getHours()).padStart(2, "0");
    var mm = String(d.getMinutes()).padStart(2, "0");
    var ss = String(d.getSeconds()).padStart(2, "0");
    return hh + ":" + mm + ":" + ss;
  }

  function adicionarLog(texto, cor) {
    var lista = $("log-lista");
    var vazio = lista.querySelector(".log-vazio");
    if (vazio) vazio.remove();

    var li = document.createElement("li");
    li.className = "log-item entrada";
    li.dataset.cor = cor || "azul";

    var hora = document.createElement("span");
    hora.className = "log-hora";
    hora.textContent = formatarHora();

    var span = document.createElement("span");
    span.className = "log-txt";
    span.textContent = texto;

    li.appendChild(hora);
    li.appendChild(span);

    lista.insertBefore(li, lista.firstChild);
    while (lista.children.length > MAX_LOGS) {
      lista.lastChild.remove();
    }

    totalLinhasLog++;
    var visiveis = lista.children.length;
    $("log-qtd").textContent = visiveis + (visiveis === 1 ? " linha" : " linhas");
  }

  function limparLog() {
    totalLinhasLog = 0;
    $("log-lista").innerHTML = '<li class="log-vazio">Registro limpo. Envie uma tarefa ou execute um cenário.</li>';
    $("log-qtd").textContent = "0 linhas";
  }

  // ========================================================= EXPLICAÇÃO GUIADA
  var guiaTravaAte = 0;
  var guiaPesoAtual = 0;
  var guiaComandoAtivo = false;
  var guiaTotalPassos = 4;

  function renderizarTrilhaGuia(total, atual) {
    var trilha = $("guia-trilha");
    if (trilha.children.length !== total) {
      trilha.textContent = "";
      for (var k = 0; k < total; k++) trilha.appendChild(document.createElement("i"));
      guiaTotalPassos = total;
    }
    var n = Number(atual) || 0;
    for (var i = 0; i < trilha.children.length; i++) {
      trilha.children[i].classList.toggle("ativo", n > 0 && (i + 1) <= n);
    }
  }

  // Faixa do rodízio: um quadradinho por pedido, na cor do servidor que atendeu
  var faixaQtd = { s0: 0, s1: 0, pulo: 0, falha: 0 };
  function faixaAdd(classe, texto, titulo) {
    var lista = $("faixa-lista");
    if (!lista) return;
    var el = document.createElement("span");
    el.className = "fx " + classe;
    el.textContent = texto;
    el.title = titulo || "";
    lista.appendChild(el);
    while (lista.children.length > 30) lista.removeChild(lista.firstChild);
    faixaQtd[classe] = (faixaQtd[classe] || 0) + 1;
    $("faixa-resumo").textContent = "51×" + faixaQtd.s0 + "  52×" + faixaQtd.s1 + "  pulos " + faixaQtd.pulo + "  falhas " + faixaQtd.falha;
  }
  function curto(id) { return String(id || "").replace("srv-500", ""); }

  function mostrarGuia(info, opcoes) {
    opcoes = opcoes || {};
    // Enquanto o modo automático está rodando, só ele (forcarAuto) ou cliques manuais nos nós alteram a narração
    if (auto && auto.ligado() && !opcoes.forcarAuto && !opcoes.cliqueNo) return;

    var agora = Date.now();
    var peso = info.peso || 1;
    if (!opcoes.forcar && !opcoes.forcarAuto && guiaComandoAtivo && peso < 8) return;
    if (!opcoes.forcar && !opcoes.forcarAuto && agora < guiaTravaAte && peso < guiaPesoAtual) return;

    guiaPesoAtual = peso;
    guiaTravaAte = agora + (info.duracao || 2800);

    var caixa = $("guia");
    caixa.dataset.cor = info.cor || "indigo";
    var emAuto = auto && auto.ligado();
    var total = emAuto ? (info.totalPassos || 9) : 0;
    var ETAPAS = { 1: "Registro", 2: "Descoberta", 3: "Rodízio + Health Check", 4: "Execução" };
    $("guia-passo").textContent = emAuto && info.passo
      ? ("Passo " + info.passo + " de " + total)
      : (info.rotulo || ETAPAS[info.passo] || "Fluxo gRPC");
    $("guia-titulo").textContent = info.titulo;
    $("guia-texto").textContent = info.texto;
    $("guia-conceito").textContent = info.conceito;
    $("guia-codigo").textContent = info.codigo;

    var obs = $("guia-observar");
    if (info.observar) {
      obs.hidden = false;
      $("guia-observar-txt").textContent = info.observar;
    } else {
      obs.hidden = true;
    }

    $("guia-trilha").style.visibility = emAuto ? "visible" : "hidden";
    if (emAuto) renderizarTrilhaGuia(total, info.passo);

    if (opcoes.comando) {
      guiaComandoAtivo = true;
      $("guia-comando").hidden = false;
      $("cmd-rotulo").textContent = opcoes.comando.rotulo || (modo === "vivo"
        ? "COMANDO NO CONSOLE DO NETBEANS"
        : "SIMULADO ATIVO · NO NETBEANS SERIA:");
      $("cmd-texto").textContent = opcoes.comando.acao;
      $("cmd-voltar").textContent = opcoes.comando.voltar || "";
      var acoes = $("cmd-acoes");
      if (opcoes.comando.acoesAuto) {
        acoes.hidden = false;
        $("btn-cmd-confirmar").hidden = !opcoes.comando.comConfirmar;
        $("cmd-fechar").hidden = true;
      } else {
        acoes.hidden = true;
        $("cmd-fechar").hidden = false;
      }
    } else if (opcoes.fecharComando) {
      fecharComandoGuia();
    }
  }

  function fecharComandoGuia() {
    guiaComandoAtivo = false;
    $("guia-comando").hidden = true;
    $("cmd-acoes").hidden = true;
    $("cmd-fechar").hidden = false;
  }

  var FICHAS_NOS = {
    nomes: {
      passo: 1, totalPassos: 4, cor: "indigo", peso: 7,
      titulo: "ServicoNomes (:50050)",
      texto: "Único endereço fixo conhecido pelo cliente e pelos servidores. Guarda o mapa id → endereço com métodos synchronized para evitar disputa entre threads.",
      conceito: "Descoberta de serviços (Service Registry)",
      codigo: "NomesServiceImpl · registrar(), desregistrar(), listar() synchronized"
    },
    cliente: {
      passo: 3, totalPassos: 4, cor: "indigo", peso: 7,
      titulo: "Cliente gRPC (Round Robin)",
      texto: "Cria os canais uma única vez em atualizarLista() e troca a lista volatile inteira. Cada envio avança o índice em região crítica curta e testa o Health Check fora do bloqueio.",
      conceito: "Round Robin + lista imutável volatile",
      codigo: "TelaCliente.avancarIndice (sync) · TelaCliente.escolherServidor"
    },
    "srv-0": {
      passo: 4, totalPassos: 4, cor: "verde", peso: 7,
      titulo: "Instância srv-50051",
      texto: "Executa o cálculo fora do synchronized para manter paralelismo e entra no bloqueio só em registrarTarefa() para gerar números sem repetição.",
      conceito: "Região crítica mínima + Health Check padrão",
      codigo: "CloudForgeServiceImpl.registrarTarefa · ServidorCloudForge.iniciar"
    },
    "srv-1": {
      passo: 4, totalPassos: 4, cor: "verde", peso: 7,
      titulo: "Instância srv-50052",
      texto: "Segunda instância do mesmo código, com contador e histórico locais independentes. Aceita comandos health off/on e atraso no console para provar tolerância a falhas.",
      conceito: "Replicação ativa + estado local por instância",
      codigo: "CloudForgeServiceImpl.executarTarefa · Context.current().isCancelled()"
    },
    historico: {
      passo: 4, totalPassos: 4, cor: "azul", peso: 7,
      titulo: "ServicoHistorico (:50060 · Bônus)",
      texto: "Processo separado que numera as tarefas de todas as instâncias numa sequência global única. Se ele cair, a tarefa não falha e fica registrada no histórico local.",
      conceito: "Estado global isolado + degradação graciosa",
      codigo: "HistoricoServiceImpl.registrar (sync) · CloudForgeServiceImpl.registrarNoGlobal"
    }
  };

  var CENARIOS = {
    not_serving: {
      rotulo: "Fora do caminho normal",
      cor: "ambar",
      titulo: "Health Check: NOT_SERVING",
      texto: "O servidor continua no ar, mas responde NOT_SERVING ao grpc.health.v1.Health. O cliente verifica a saúde antes do envio, pula a instância e redireciona a tarefa para a saudável.",
      conceito: "Health Check (grpc.health.v1.Health)",
      codigo: "ServidorCloudForge.iniciar (HealthStatusManager) · TelaCliente.escolherServidor",
      comando: {
        acao: "No console do srv-50052, digite: health off",
        voltar: "Para voltar ao rodízio: health on"
      }
    },
    queda: {
      rotulo: "Fora do caminho normal",
      cor: "vermelho",
      titulo: "Queda de instância (UNAVAILABLE)",
      texto: "A instância foi encerrada sem desregistrar no ServicoNomes. O cliente detecta UNAVAILABLE no Health Check, pula o servidor morto e mantém o serviço rodando na outra instância.",
      conceito: "Tolerância a falhas · detecção por Health Check",
      codigo: "TelaCliente.escolherServidor (catch StatusRuntimeException → UNAVAILABLE)",
      comando: {
        acao: "No NetBeans, pare a aba do srv-50052 (botão quadrado vermelho)",
        voltar: "Para subir de novo: Run File em Servidor50052.java (contador reinicia em #1)"
      }
    },
    deadline: {
      rotulo: "Fora do caminho normal",
      cor: "vermelho",
      titulo: "Deadline de 3 s esgotado",
      texto: "Com atraso de 5000 ms, o Health Check ainda retorna SERVING, mas ExecutarTarefa estoura o prazo de 3 s. O cliente recebe DEADLINE_EXCEEDED e o servidor descarta a tarefa sem gastar número.",
      conceito: "Deadline gRPC + cancelamento cooperativo",
      codigo: "TelaCliente.enviarTarefa (withDeadlineAfter 3 s) · CloudForgeServiceImpl (Context.current().isCancelled())",
      comando: {
        acao: "No console do srv-50052, digite: atraso 5000",
        voltar: "Para voltar ao normal: atraso 0"
      }
    },
    nenhum: {
      rotulo: "Fora do caminho normal",
      cor: "vermelho",
      titulo: "Nenhum servidor saudável",
      texto: "O cliente testa cada instância da lista uma única vez a partir do índice do rodízio. Se todas estiverem fora do ar ou NOT_SERVING, escolherServidor() devolve null sem travar o cliente.",
      conceito: "Falha graciosa no balanceador do cliente",
      codigo: "TelaCliente.escolherServidor (retorna null) · TelaCliente.enviarTarefa",
      comando: {
        acao: "Digite health off no srv-50051 e pare (ou health off) o srv-50052",
        voltar: "Para recuperar: health on e subir novamente o servidor parado"
      }
    }
  };

  // =============================================== FILA DE REPRODUÇÃO CADENCIADA
  // Garante ritmo legível (~1,2–1,5 s por ponto no padrão "lento") mesmo quando
  // os eventos reais chegam da ponte em poucos milissegundos.
  var reprodutor = (function () {
    var geracao = 0;
    var filaPedidos = [];       // buckets em ordem FIFO de chegada
    var mapaPedidos = {};       // pedidoId -> bucket
    var abertosNaRede = {};     // pedidoId -> true (detecta rajada concorrente real)
    var ultimoPedidoLog = null; // liga logs do servidor ao pedido que os gerou
    var emExecucao = 0;
    var ultimaSaidaParalela = 0;
    var marcacaoConcAte = 0;
    var esperandoVazio = [];
    var agendadorTimer = null;

    function contarPendentes() {
      var n = 0;
      for (var i = 0; i < filaPedidos.length; i++) {
        n += filaPedidos[i].eventos.length;
      }
      return n;
    }

    function atualizarBadgeFila() {
      var n = contarPendentes();
      var el = $("fila-pill");
      if (n > 0) {
        el.hidden = false;
        el.textContent = "fila: " + n;
      } else {
        el.hidden = true;
      }
    }

    function ocioso() {
      return emExecucao === 0 && filaPedidos.length === 0;
    }

    function notificarSeVazio() {
      atualizarBadgeFila();
      if (ocioso()) {
        if (ultimoEstadoRecebido) aplicarEstado(ultimoEstadoRecebido, true);
        var lista = esperandoVazio.slice();
        esperandoVazio = [];
        lista.forEach(function (fn) { fn(); });
      }
    }

    function esperarPausa(ms, gen) {
      return new Promise(function (resolve) {
        var falta = ms;
        var antes = Date.now();
        (function tick() {
          if (gen !== geracao) return resolve(false);
          var agora = Date.now();
          if (!(auto && auto.pausado())) falta -= (agora - antes);
          antes = agora;
          if (falta <= 0 && !(auto && auto.pausado())) return resolve(true);
          setTimeout(tick, Math.max(25, Math.min(100, falta || 80)));
        })();
      });
    }

    function marcarRajadaConcorrente(ms) {
      marcacaoConcAte = Math.max(marcacaoConcAte, Date.now() + (ms || 2500));
    }

    function obterBucket(pedidoId) {
      var b = mapaPedidos[pedidoId];
      if (!b) {
        b = { pedido: pedidoId, eventos: [], rodando: false, concluido: false, paralelo: false };
        mapaPedidos[pedidoId] = b;
        filaPedidos.push(b);
      }
      return b;
    }

    function ehLogDePedido(texto) {
      return /^(Pulou |Respondeu |FALHA em |Nenhum servidor disponível)/.test(texto || "");
    }

    function enfileirar(ev) {
      if (!ev || !ev.tipo) return;

      // Eventos imediatos (fora da cadência de pacotes)
      if (ev.tipo === "ola") {
        atualizarModoUI("vivo");
        adicionarLog("Conectado à ponte ao vivo em /api/eventos.", "azul");
        mostrarGuia({
          passo: 2, totalPassos: 4, cor: "verde", peso: 3, duracao: 3200,
          titulo: "Ponte gRPC conectada",
          texto: "O painel está observando os processos reais em localhost via SSE. Os eventos entram na fila de reprodução para facilitar a leitura em sala.",
          conceito: "Cliente gRPC observável (PontePainel)",
          codigo: "PontePainel.java · mesma lógica de rodízio e Health Check do TelaCliente"
        });
        return;
      }

      if (ev.tipo === "nomes") {
        renderizarNomes(!!ev.ok, servidoresLista, false);
        if (!ev.ok) {
          ativarNo($("no-nomes"), "vermelho", 900);
          mostrarGuia({
            rotulo: "Fora do caminho normal", cor: "vermelho", peso: 6, duracao: 4500,
            titulo: "ServicoNomes indisponível",
            texto: "A chamada Listar() para localhost:50050 falhou. Os servidores que já estavam na lista continuam funcionando até nova atualização.",
            conceito: "Desacoplamento da descoberta",
            codigo: "TelaCliente.atualizarLista · catch StatusRuntimeException"
          });
        }
        return;
      }

      if (ev.tipo === "estado") {
        ultimoEstadoRecebido = ev;
        // Saúde e nomes sempre atualizam na hora; totais esperam a fila esvaziar
        aplicarEstado(ev, ocioso());
        var copiaOuv = ouvintesEstado.slice();
        copiaOuv.forEach(function (fn) { fn(ev); });
        return;
      }

      if (ev.tipo === "lista") {
        ultimoPedidoLog = null;
        if (Array.isArray(ev.servidores) && ev.servidores.length) {
          servidoresLista = ev.servidores.slice();
          for (var i = 0; i < Math.min(2, servidoresLista.length); i++) {
            slots[i].id = servidoresLista[i];
            renderizarSlot(i);
          }
          atualizarPonteiroRodizio();
        }
        renderizarNomes(true, servidoresLista, !!ev.historico);
        var durL = Math.round(vel().lista * 0.55);
        viajarPonto({
          fio: "cli-nomes", cor: COR.azul, r: 8, dur: durL,
          aoChegar: function () {
            ativarNo($("no-nomes"), "azul", 520);
            viajarPonto({
              fio: "nomes-cli", cor: COR.azul, r: 8, dur: durL,
              aoChegar: function () {
                ativarNo($("no-cliente"), "azul", 480);
                definirUltimoCliente("lista atualizada (" + servidoresLista.length + " servidores)", "azul");
              }
            });
          }
        });
        mostrarGuia({
          passo: 2, totalPassos: 4, cor: "azul", peso: 3, duracao: 3200,
          titulo: "Lista descoberta no ServicoNomes",
          texto: "O cliente consultou Listar() na porta 50050, criou canais e stubs uma única vez e trocou a lista imutável de forma atômica.",
          conceito: "Descoberta + canais reutilizados + lista volatile",
          codigo: "TelaCliente.atualizarLista · List.copyOf(nova)"
        });
        return;
      }

      if (ev.tipo === "log") {
        if (ehLogDePedido(ev.texto) && ultimoPedidoLog !== null && mapaPedidos[ultimoPedidoLog]) {
          mapaPedidos[ultimoPedidoLog].eventos.push(ev);
          atualizarBadgeFila();
          agendar();
        } else {
          adicionarLog(ev.texto || "", ev.cor || "azul");
        }
        return;
      }

      // Eventos de um pedido gRPC: rodizio, health, healthResp, envio, resposta, erro, nenhum
      if (typeof ev.pedido === "number") {
        var b = obterBucket(ev.pedido);
        b.eventos.push(ev);
        ultimoPedidoLog = ev.pedido;

        if (ev.tipo === "rodizio") {
          abertosNaRede[ev.pedido] = true;
          var qtdAbertos = Object.keys(abertosNaRede).length;
          if (qtdAbertos > 1 || Date.now() < marcacaoConcAte) {
            // Intercalação de threads detectada (ex.: Concorrência 20)
            b.paralelo = true;
            Object.keys(abertosNaRede).forEach(function (pid) {
              if (mapaPedidos[pid]) mapaPedidos[pid].paralelo = true;
            });
          }
        } else if (ev.tipo === "resposta" || ev.tipo === "erro" || ev.tipo === "nenhum") {
          delete abertosNaRede[ev.pedido];
          b.concluido = true;
          if (ev.tipo === "erro" && ev.codigo === "DEADLINE_EXCEEDED" && auto && auto.notificarDeadline) {
            auto.notificarDeadline();
          }
        }

        atualizarBadgeFila();
        agendar();
      }
    }

    function agendar() {
      if (agendadorTimer) return;
      agendadorTimer = setTimeout(function () {
        agendadorTimer = null;
        despachar();
      }, 16);
    }

    function despachar() {
      var gen = geracao;
      if (auto && auto.pausado()) {
        setTimeout(despachar, 120);
        return;
      }
      if (!filaPedidos.length) {
        notificarSeVazio();
        return;
      }

      // Procura próximo bucket que ainda não está rodando
      var prox = null;
      for (var i = 0; i < filaPedidos.length; i++) {
        if (!filaPedidos[i].rodando) { prox = filaPedidos[i]; break; }
      }
      if (!prox) return;

      // Modo serial: espera o pedido atual concluir antes de iniciar o próximo
      if (!prox.paralelo && emExecucao > 0) return;

      // Modo paralelo (Concorrência 20): limita paralelismo visual e escalona partidas
      if (prox.paralelo) {
        if (emExecucao >= 20) return;
        var faltaStagger = (ultimaSaidaParalela + vel().concStagger) - Date.now();
        if (faltaStagger > 0) {
          setTimeout(function () { if (gen === geracao) despachar(); }, faltaStagger);
          return;
        }
        ultimaSaidaParalela = Date.now();
      }

      rodarBucket(prox, gen);

      // Se houver mais buckets paralelos na fila, agenda a próxima saída escalonada
      if (prox.paralelo) {
        setTimeout(function () {
          if (gen === geracao) despachar();
        }, vel().concStagger);
      }
    }

    function removerBucket(b) {
      var idx = filaPedidos.indexOf(b);
      if (idx >= 0) filaPedidos.splice(idx, 1);
      delete mapaPedidos[b.pedido];
      delete tarefaPorPedido[b.pedido];
    }

    function rodarBucket(b, gen) {
      b.rodando = true;
      emExecucao++;

      function proximoPasso() {
        if (gen !== geracao) return terminar();
        if (auto && auto.pausado()) {
          return esperarPausa(120, gen).then(proximoPasso);
        }
        if (!b.eventos.length) {
          // Pedido ainda em andamento na rede (ex.: esperando 3 s do deadline): aguarda próximo evento
          if (!b.concluido) {
            setTimeout(proximoPasso, 60);
            return;
          }
          var pausaFim = b.paralelo ? 60 : vel().pausaPedido;
          return esperarPausa(pausaFim, gen).then(terminar);
        }

        var ev = b.eventos.shift();
        atualizarBadgeFila();

        reproduzirEvento(ev, b.paralelo, gen).then(function (ok) {
          if (!ok || gen !== geracao) return terminar();
          proximoPasso();
        });
      }

      function terminar() {
        emExecucao = Math.max(0, emExecucao - 1);
        removerBucket(b);
        notificarSeVazio();
        if (gen === geracao) despachar();
      }

      proximoPasso();
    }

    /* Reproduz um evento isolado e resolve quando sua animação + atualização terminam. */
    function reproduzirEvento(ev, paralelo, gen) {
      var v = vel();

      if (ev.tipo === "log") {
        adicionarLog(ev.texto || "", ev.cor || "azul");
        return Promise.resolve(true);
      }

      if (ev.tipo === "rodizio") {
        if (ev.pedido && !pedidosContados[ev.pedido]) {
          pedidosContados[ev.pedido] = true;
          contadores.enviadas++;
          atualizarContadoresUI();
        }
        proximoIndice = typeof ev.proximo === "number" ? ev.proximo : 0;
        atualizarPonteiroRodizio();
        piscarSyncChip();
        return esperarPausa(paralelo ? 35 : 160, gen);
      }

      if (ev.tipo === "health") {
        var idxH = slotDeServidor(ev.servidor);
        if (idxH < 0) return Promise.resolve(true);
        var durH = paralelo ? v.concHealth : v.health;
        return viajarPonto({
          fio: "cli-srv-" + idxH,
          cor: COR.papel,
          oco: true,
          r: 8,
          dur: durH,
          rotulo: paralelo ? "" : "health",
          aoChegar: function () { ativarNo($("no-srv-" + idxH), "indigo", 360); }
        });
      }

      if (ev.tipo === "healthResp") {
        var idxHR = slotDeServidor(ev.servidor);
        var status = ev.status || "UNKNOWN";
        var saudavel = status === "SERVING";
        if (!saudavel) faixaAdd("pulo", "✕" + curto(ev.servidor), "pulou " + ev.servidor + ": " + status);
        var corHR = saudavel ? COR.verde : (status === "NOT_SERVING" ? COR.ambar : COR.vermelho);
        var durHR = paralelo ? v.concHealth : v.health;

        var promHR = idxHR >= 0 ? viajarPonto({
          fio: "srv-" + idxHR + "-cli",
          cor: corHR,
          r: 8,
          dur: durHR,
          rotulo: saudavel ? (paralelo ? "" : "SERVING") : status,
          sempreRotulo: !saudavel,
          aoChegar: function () {
            if (!saudavel) {
              contadores.puladas++;
              atualizarContadoresUI();
              ativarNo($("no-cliente"), status === "NOT_SERVING" ? "ambar" : "vermelho", 520);
              definirUltimoCliente("pulou " + ev.servidor + " (" + status + ")", status === "NOT_SERVING" ? "ambar" : "vermelho");
              mostrarGuia({
                passo: 3, totalPassos: 4,
                cor: status === "NOT_SERVING" ? "ambar" : "vermelho", peso: 5, duracao: 4200,
                titulo: "Health Check pulou " + ev.servidor,
                texto: "Antes de enviar a tarefa, o cliente recebeu " + status + " de " + ev.servidor + " e passou imediatamente para a próxima instância da lista.",
                conceito: "Health Check antes de cada envio",
                codigo: "TelaCliente.escolherServidor · Health.Check com prazo de 2 s fora do bloqueio"
              });
            } else {
              ativarNo($("no-cliente"), "verde", 320);
            }
          }
        }) : Promise.resolve(true);

        // Pausa legível entre o Health.Check e o envio da tarefa
        return promHR.then(function (ok) {
          if (!ok) return false;
          return esperarPausa(paralelo ? 90 : v.pausaHealth, gen);
        });
      }

      if (ev.tipo === "envio") {
        tarefaPorPedido[ev.pedido] = ev.tarefa || "";
        var idxE = slotDeServidor(ev.servidor);
        var durE = paralelo ? v.concDot : v.tarefa;
        definirUltimoCliente("enviando " + (ev.tarefa || "tarefa") + " → " + ev.servidor, "indigo");
        mostrarGuia({
          passo: 3, totalPassos: 4, cor: "indigo", peso: 2, duracao: 1800,
          titulo: "Tarefa enviada para " + ev.servidor,
          texto: "O servidor respondeu SERVING no Health Check. A requisição " + (ev.tarefa || "") + " seguiu por gRPC com deadline de 3 segundos.",
          conceito: "Round Robin + deadline por chamada",
          codigo: "TelaCliente.enviarTarefa · stub.withDeadlineAfter(3, SECONDS)"
        });
        if (idxE < 0) return Promise.resolve(true);
        return viajarPonto({
          fio: "cli-srv-" + idxE,
          cor: COR.indigo,
          r: 7.8,
          dur: durE,
          rotulo: paralelo ? "" : "tarefa",
          aoChegar: function () {
            ativarNo($("no-srv-" + idxE), "indigo", 520);
            if (slots[idxE] && slots[idxE].saude !== "FORA") {
              slots[idxE].detalhe = "processando " + (ev.tarefa || "tarefa") + "…";
              renderizarSlot(idxE);
            }
          }
        });
      }

      if (ev.tipo === "resposta") {
        var idxR = slotDeServidor(ev.servidor);
        faixaAdd(curto(ev.servidor) === "52" ? "s1" : "s0", curto(ev.servidor), ev.servidor + " · tarefa #" + ev.idTarefa);
        var durR = paralelo ? v.concDot : v.tarefa;
        var durHist = paralelo ? Math.round(v.concDot * 0.9) : v.hist;

        if (idxR >= 0) {
          ativarNo($("no-srv-" + idxR), "verde", 520);
          // Dispara o pontinho bônus para o ServicoHistorico em paralelo à volta da resposta
          if (ev.global && ev.global > 0) {
            viajarPonto({
              fio: "srv-" + idxR + "-hist",
              cor: COR.verde,
              r: 6.5,
              dur: durHist,
              aoChegar: function () {
                ativarNo($("no-historico"), "verde", 560);
                renderizarHistorico({
                  ok: true,
                  total: Math.max(histUI.total + 1, ev.global),
                  ultima: "global #" + ev.global + " (" + ev.servidor + ")"
                });
              }
            });
          }
        }

        var promR = idxR >= 0 ? viajarPonto({
          fio: "srv-" + idxR + "-cli",
          cor: COR.verde,
          r: 7.8,
          dur: durR,
          rotulo: ev.idTarefa ? ("#" + ev.idTarefa) : "",
          aoChegar: function () {
            // Cartões e contadores atualizam NA CHEGADA do ponto!
            contadores.respondidas++;
            atualizarContadoresUI();

            var slotR = slots[idxR];
            if (typeof ev.idTarefa === "number") {
              if (slotR.numeros.indexOf(ev.idTarefa) < 0) {
                slotR.numeros.push(ev.idTarefa);
              }
              slotR.total = Math.max(slotR.total, ev.idTarefa);
              var desc = tarefaPorPedido[ev.pedido] || "";
              slotR.ultima = "#" + ev.idTarefa + (desc ? (" " + desc) : "");
              renderizarTira(idxR);
            }
            var resCurto = ev.resultado ? String(ev.resultado) : "";
            if (resCurto.length > 26) resCurto = resCurto.slice(0, 26) + "…";
            slotR.detalhe = resCurto + (typeof ev.ms === "number" ? (" · " + ev.ms + " ms") : "");
            renderizarSlot(idxR);

            ativarNo($("no-cliente"), "verde", 460);
            definirUltimoCliente(ev.servidor + " respondeu #" + ev.idTarefa + (ev.global > 0 ? (" · global #" + ev.global) : ""), "verde");
            mostrarGuia({
              passo: 4, totalPassos: 4, cor: "verde", peso: 2, duracao: 2400,
              titulo: ev.servidor + " concluiu tarefa #" + ev.idTarefa,
              texto: "Cálculo feito fora do bloqueio, numeração local em registrarTarefa() synchronized"
                + (ev.global > 0 ? (" e registro global #" + ev.global + " no ServicoHistorico.") : "."),
              conceito: ev.global > 0 ? "Região crítica mínima + histórico global" : "Região crítica mínima por instância",
              codigo: "CloudForgeServiceImpl.registrarTarefa (sync) · registrarNoGlobal()"
            });
          }
        }) : Promise.resolve(true);

        return promR;
      }

      if (ev.tipo === "erro") {
        faixaAdd("falha", "!" + curto(ev.servidor), ev.servidor + ": " + ev.codigo);
        var idxErr = slotDeServidor(ev.servidor);
        var codigo = ev.codigo || "ERRO";
        var durErr = paralelo ? v.concDot : v.tarefa;
        if (idxErr >= 0) ativarNo($("no-srv-" + idxErr), "vermelho", 850);

        return idxErr >= 0 ? viajarPonto({
          fio: "srv-" + idxErr + "-cli",
          cor: COR.vermelho,
          r: 8,
          dur: durErr,
          rotulo: codigo,
          sempreRotulo: true,
          rotuloAbaixo: true,
          aoChegar: function () {
            contadores.falhas++;
            atualizarContadoresUI();
            var slotErr = slots[idxErr];
            slotErr.detalhe = codigo === "DEADLINE_EXCEEDED"
              ? ("prazo 3 s estourado · descartada (" + (ev.ms || 3000) + " ms)")
              : (codigo + " (" + (ev.ms || 0) + " ms)");
            renderizarSlot(idxErr);
            ativarNo($("no-cliente"), "vermelho", 700);
            definirUltimoCliente("FALHA em " + ev.servidor + ": " + codigo, "vermelho");
            if (codigo === "DEADLINE_EXCEEDED") {
              mostrarGuia({
                rotulo: "Fora do caminho normal", cor: "vermelho", peso: 6, duracao: 5200,
                titulo: "DEADLINE_EXCEEDED em " + ev.servidor,
                texto: "O servidor demorou mais de 3 s. O cliente encerrou a espera e o servidor detectou Context.current().isCancelled(), descartando a tarefa sem gastar número.",
                conceito: "Deadline gRPC + cancelamento no servidor",
                codigo: "TelaCliente.enviarTarefa (3 s) · CloudForgeServiceImpl.executarTarefa"
              });
            } else if (codigo === "INVALID_ARGUMENT") {
              mostrarGuia({
                rotulo: "Fora do caminho normal", cor: "vermelho", peso: 5, duracao: 4200,
                titulo: "Entrada inválida (" + codigo + ")",
                texto: "O servidor validou os dados recebidos e devolveu Status.INVALID_ARGUMENT sem consumir um número do contador.",
                conceito: "Códigos de status gRPC",
                codigo: "CloudForgeServiceImpl.processar · TelaCliente.mensagemDeErro"
              });
            } else {
              mostrarGuia({
                rotulo: "Fora do caminho normal", cor: "vermelho", peso: 5, duracao: 4500,
                titulo: "Falha " + codigo + " em " + ev.servidor,
                texto: "A chamada gRPC falhou com " + codigo + ". O cliente trata a exceção, registra o erro e segue operacional.",
                conceito: "Tratamento de StatusRuntimeException",
                codigo: "TelaCliente.mensagemDeErro"
              });
            }
          }
        }) : Promise.resolve(true);
      }

      if (ev.tipo === "nenhum") {
        faixaAdd("falha", "—", "nenhum servidor disponível");
        if (ev.pedido && !pedidosContados[ev.pedido]) {
          pedidosContados[ev.pedido] = true;
          contadores.enviadas++;
        }
        contadores.falhas++;
        atualizarContadoresUI();
        piscarClienteErro();
        definirUltimoCliente("Nenhum servidor saudável disponível", "vermelho");
        mostrarGuia({
          rotulo: "Fora do caminho normal", cor: "vermelho", peso: 6, duracao: 5200,
          titulo: "Nenhum servidor disponível",
          texto: "O rodízio testou todas as instâncias da lista e nenhuma respondeu SERVING. O cliente informa o erro sem travar a interface.",
          conceito: "Falha total detectada pelo Health Check",
          codigo: "TelaCliente.escolherServidor → null · TelaCliente.enviarTarefa"
        });
        return esperarPausa(paralelo ? 100 : 450, gen);
      }

      return Promise.resolve(true);
    }

    function esperarVazio() {
      if (ocioso()) return Promise.resolve();
      return new Promise(function (resolve) { esperandoVazio.push(resolve); });
    }

    function limpar() {
      geracao++;
      filaPedidos = [];
      mapaPedidos = {};
      abertosNaRede = {};
      ultimoPedidoLog = null;
      emExecucao = 0;
      limparParticulas();
      atualizarBadgeFila();
      if (ultimoEstadoRecebido) aplicarEstado(ultimoEstadoRecebido, true);
      var lista = esperandoVazio.slice();
      esperandoVazio = [];
      lista.forEach(function (fn) { fn(); });
    }

    return {
      enfileirar: enfileirar,
      ocioso: ocioso,
      esperarVazio: esperarVazio,
      marcarRajadaConcorrente: marcarRajadaConcorrente,
      limpar: limpar,
      contarPendentes: contarPendentes
    };
  })();

  function processarEvento(ev) {
    reprodutor.enfileirar(ev);
  }

  // ======================================================== SHA-256 PURO EM JS
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function sha256Hex(texto) {
    var bytes = new TextEncoder().encode(texto);
    var bitLen = bytes.length * 8;
    var totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
    var buf = new Uint8Array(totalLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(totalLen - 4, bitLen >>> 0, false);

    var h = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    var w = new Int32Array(64);
    function rrot(v, n) { return (v >>> n) | (v << (32 - n)); }

    for (var off = 0; off < totalLen; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (var j = 16; j < 64; j++) {
        var s0 = rrot(w[j - 15], 7) ^ rrot(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        var s1 = rrot(w[j - 2], 17) ^ rrot(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (var k = 0; k < 64; k++) {
        var S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + SHA_K[k] + w[k]) | 0;
        var S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    return h.map(function (v) { return (v >>> 0).toString(16).padStart(8, "0"); }).join("");
  }

  // ======================================================= MODELO SIMULADO JS
  var simulador = (function () {
    var PRAZO_MS = 3000;
    var ativo = false;
    var timerVigiar = null;
    var indice = 0;
    var numeroPedido = 0;

    var estado = {
      nomesOk: true,
      servidores: [
        { id: "srv-50051", porta: 50051, saude: "SERVING", atrasoMs: 0, proximoNumero: 1, historico: [] },
        { id: "srv-50052", porta: 50052, saude: "SERVING", atrasoMs: 0, proximoNumero: 1, historico: [] }
      ],
      historico: { ok: true, proximoGlobal: 1, registros: [] }
    };

    function emitir(ev) { processarEvento(ev); }
    function esperar(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

    function formatarDoubleJava(v) {
      return Number.isInteger(v) ? v.toFixed(1) : String(Number(v.toFixed(4)));
    }

    function processarTarefa(tipo, entrada) {
      var txt = String(entrada || "").trim();
      if (tipo === "CALCULO") {
        if (!/^-?\d+$/.test(txt)) throw new Error("Entrada inválida: " + entrada);
        var n = parseInt(txt, 10);
        if (n < 0 || n > 1000) throw new Error("Entrada inválida: " + entrada);
        var total = 1n;
        for (var i = 2n; i <= BigInt(n); i++) total *= i;
        return n + "! = " + total.toString();
      }
      if (tipo === "PROCESSAMENTO_DADOS") {
        var partes = txt.split(",");
        if (!txt || !partes.length) throw new Error("Entrada inválida: " + entrada);
        var soma = 0;
        for (var j = 0; j < partes.length; j++) {
          var v = Number(partes[j].trim());
          if (partes[j].trim() === "" || !Number.isFinite(v)) throw new Error("Entrada inválida: " + entrada);
          soma += v;
        }
        var media = soma / partes.length;
        return "soma = " + formatarDoubleJava(soma) + " | média = " + formatarDoubleJava(media);
      }
      if (tipo === "HASH") {
        return sha256Hex(txt);
      }
      throw new Error("Entrada inválida: " + entrada);
    }

    function avancarIndice(tamanho) {
      var atual = indice % tamanho;
      indice = (atual + 1) % tamanho;
      return atual;
    }

    function emitirEstado() {
      var srvs = estado.servidores.map(function (s) {
        var total = s.saude === "FORA" ? -1 : s.historico.length;
        var ultima = (s.saude !== "FORA" && s.historico.length)
          ? s.historico[s.historico.length - 1]
          : "";
        return { id: s.id, porta: s.porta, saude: s.saude, total: total, ultima: ultima };
      });
      var h = estado.historico;
      var ultGlobal = "";
      if (h.ok && h.registros.length) {
        var r = h.registros[h.registros.length - 1];
        ultGlobal = "global #" + r.numeroGlobal + " (" + r.instancia + ")";
      }
      emitir({
        tipo: "estado",
        nomes: estado.nomesOk,
        servidores: srvs,
        historico: { ok: h.ok, total: h.registros.length, ultima: ultGlobal }
      });
      estado.servidores.forEach(function (s, idx) {
        $("srv-" + idx + "-atraso").hidden = !(s.atrasoMs > 0 && s.saude !== "FORA");
      });
    }

    function enviarTarefa(tipo, entrada) {
      var pedido = ++numeroPedido;
      var lista = estado.servidores;
      if (!lista.length) {
        emitir({ tipo: "nenhum", pedido: pedido });
        emitir({ tipo: "log", texto: "Nenhum servidor disponível: todos fora do ar ou NOT_SERVING.", cor: "vermelho" });
        return Promise.resolve();
      }
      var inicio = avancarIndice(lista.length);
      emitir({
        tipo: "rodizio",
        pedido: pedido,
        indice: inicio,
        proximo: (inicio + 1) % lista.length
      });

      var tentativa = 0;
      function testarProximo() {
        if (tentativa >= lista.length) {
          emitir({ tipo: "nenhum", pedido: pedido });
          emitir({ tipo: "log", texto: "Nenhum servidor disponível: todos fora do ar ou NOT_SERVING.", cor: "vermelho" });
          return Promise.resolve();
        }
        var s = lista[(inicio + tentativa) % lista.length];
        tentativa++;
        emitir({ tipo: "health", pedido: pedido, servidor: s.id });

        var tempoHealth = 4 + Math.floor(Math.random() * 4);
        return esperar(tempoHealth).then(function () {
          var status = s.saude === "FORA" ? "UNAVAILABLE" : s.saude;
          emitir({ tipo: "healthResp", pedido: pedido, servidor: s.id, status: status });
          if (status === "SERVING") {
            return executarNoServidor(pedido, s, tipo, entrada);
          }
          emitir({ tipo: "log", texto: "Pulou " + s.id + ": " + status, cor: "amarelo" });
          return testarProximo();
        });
      }

      return testarProximo();
    }

    function executarNoServidor(pedido, s, tipo, entrada) {
      emitir({ tipo: "envio", pedido: pedido, servidor: s.id, tarefa: tipo + " " + entrada });
      var t0 = performance.now();
      var tempoExec = s.atrasoMs + 16 + Math.floor(Math.random() * 10);

      if (tempoExec > PRAZO_MS) {
        return esperar(PRAZO_MS).then(function () {
          var ms = Math.round(performance.now() - t0);
          emitir({ tipo: "erro", pedido: pedido, servidor: s.id, codigo: "DEADLINE_EXCEEDED", ms: ms });
          emitir({
            tipo: "log",
            texto: "FALHA em " + s.id + ": DEADLINE_EXCEEDED - demorou mais que o prazo de 3s",
            cor: "vermelho"
          });
        });
      }

      return esperar(tempoExec).then(function () {
        var ms = Math.round(performance.now() - t0);
        if (s.saude === "FORA") {
          emitir({ tipo: "erro", pedido: pedido, servidor: s.id, codigo: "UNAVAILABLE", ms: ms });
          emitir({ tipo: "log", texto: "FALHA em " + s.id + ": UNAVAILABLE - está fora do ar", cor: "vermelho" });
          return;
        }
        var resultado;
        try {
          resultado = processarTarefa(tipo, entrada);
        } catch (err) {
          emitir({ tipo: "erro", pedido: pedido, servidor: s.id, codigo: "INVALID_ARGUMENT", ms: ms });
          emitir({ tipo: "log", texto: "FALHA em " + s.id + ": INVALID_ARGUMENT - " + err.message, cor: "vermelho" });
          return;
        }

        var descricao = tipo + " " + entrada;
        var idTarefa = s.proximoNumero++;
        s.historico.push("#" + idTarefa + " " + descricao);

        var numGlobal = 0;
        if (estado.historico.ok) {
          numGlobal = estado.historico.proximoGlobal++;
          estado.historico.registros.push({
            numeroGlobal: numGlobal,
            instancia: s.id,
            idTarefa: idTarefa,
            descricao: descricao
          });
        }

        emitir({
          tipo: "resposta",
          pedido: pedido,
          servidor: s.id,
          idTarefa: idTarefa,
          global: numGlobal,
          ms: ms,
          resultado: resultado
        });
        var globalTxt = numGlobal > 0 ? ("  |  global #" + numGlobal) : "";
        emitir({
          tipo: "log",
          texto: "Respondeu " + s.id + "  |  tarefa #" + idTarefa + globalTxt + "  |  " + resultado,
          cor: "verde"
        });
      });
    }

    function acao(nome, tipo, entrada) {
      if (nome === "enviar") {
        return enviarTarefa(tipo, entrada).then(emitirEstado);
      }
      if (nome === "rr6") {
        return new Promise(function (resolve) {
          (function enviarSequencia(restantes) {
            if (restantes <= 0) {
              emitirEstado();
              return resolve();
            }
            enviarTarefa(tipo, entrada).then(function () {
              emitirEstado();
              setTimeout(function () { enviarSequencia(restantes - 1); }, 30);
            });
          })(6);
        });
      }
      if (nome === "conc20") {
        reprodutor.marcarRajadaConcorrente(3000);
        mostrarGuia({
          passo: 4, totalPassos: 4, cor: "indigo", peso: 4, duracao: 3800,
          titulo: "Concorrência: 20 envios simultâneos",
          texto: "20 threads disputam avancarIndice() synchronized, fazem Health Check fora do bloqueio e chegam em paralelo às instâncias sem repetir nenhum número.",
          conceito: "Exclusão mútua curta + paralelismo real",
          codigo: "TelaCliente.btnVariasActionPerformed · CloudForgeServiceImpl.registrarTarefa"
        });
        var promessas = [];
        for (var n = 0; n < 20; n++) {
          (function (atrasoThread) {
            promessas.push(esperar(atrasoThread).then(function () {
              return enviarTarefa(tipo, entrada);
            }));
          })(Math.floor(Math.random() * 35));
        }
        return Promise.all(promessas).then(emitirEstado);
      }
      if (nome === "estado") {
        estado.servidores.forEach(function (s, idx) {
          viajarPonto({ fio: "cli-srv-" + idx, cor: COR.azul, r: 5.5, dur: Math.round(vel().lista * 0.7) });
          if (s.saude === "FORA") {
            emitir({ tipo: "log", texto: "Estado de " + s.id + ": UNAVAILABLE", cor: "vermelho" });
          } else {
            emitir({ tipo: "log", texto: "Estado de " + s.id + ": total processado = " + s.historico.length, cor: "azul" });
            s.historico.slice(-5).forEach(function (linha) {
              emitir({ tipo: "log", texto: "      " + linha, cor: "azul" });
            });
          }
        });
        emitirEstado();
        mostrarGuia({
          passo: 4, totalPassos: 4, cor: "azul", peso: 4, duracao: 3200,
          titulo: "Estado local de cada instância",
          texto: "ObterEstado() é synchronized e devolve o total processado e as 5 últimas tarefas de cada instância. Cada servidor mantém seu próprio contador (#1, #2, ...).",
          conceito: "Estado local por instância",
          codigo: "CloudForgeServiceImpl.obterEstado (synchronized)"
        });
        return Promise.resolve();
      }
      if (nome === "global") {
        viajarPonto({
          fio: "cli-hist", cor: COR.azul, r: 8, dur: vel().hist,
          aoChegar: function () { ativarNo($("no-historico"), "azul", 520); }
        });
        var h = estado.historico;
        emitir({ tipo: "log", texto: "Histórico global: total = " + h.registros.length + " (últimos 10)", cor: "azul" });
        h.registros.slice(-10).forEach(function (reg) {
          emitir({
            tipo: "log",
            texto: "      global #" + reg.numeroGlobal + "  " + reg.instancia + " tarefa #" + reg.idTarefa + "  " + reg.descricao,
            cor: "azul"
          });
        });
        emitirEstado();
        mostrarGuia({
          passo: 4, totalPassos: 4, cor: "azul", peso: 4, duracao: 3200,
          titulo: "Histórico global (Bônus)",
          texto: "O ServicoHistorico (:50060) reúne as tarefas de todas as instâncias numa sequência única, sem duplicar números entre srv-50051 e srv-50052.",
          conceito: "Serviço auxiliar de estado compartilhado",
          codigo: "HistoricoServiceImpl.listar · TelaCliente.verHistoricoGlobal"
        });
        return Promise.resolve();
      }
      if (nome === "atualizar") {
        emitir({
          tipo: "lista",
          servidores: estado.servidores.map(function (s) { return s.id; }),
          historico: estado.historico.ok
        });
        emitir({
          tipo: "log",
          texto: "Serviço de nomes informou " + estado.servidores.length + " servidor(es) e o serviço de histórico.",
          cor: "azul"
        });
        emitirEstado();
        return Promise.resolve();
      }
      return Promise.resolve();
    }

    function definirServidor(idx, cfg) {
      var s = estado.servidores[idx];
      if (!s) return;
      if (cfg.reiniciar) {
        s.proximoNumero = 1;
        s.historico = [];
      }
      if (cfg.saude !== undefined) s.saude = cfg.saude;
      if (cfg.atrasoMs !== undefined) s.atrasoMs = cfg.atrasoMs;
      emitirEstado();
      atualizarBotoesCenario();
    }

    function apontarProximo(idx) {
      indice = idx % estado.servidores.length;
      proximoIndice = indice;
      atualizarPonteiroRodizio();
    }

    function alternarCenario(nome) {
      var s1 = estado.servidores[0];
      var s2 = estado.servidores[1];

      if (nome === "not_serving") {
        if (s2.saude === "NOT_SERVING") {
          s2.saude = "SERVING";
          emitir({ tipo: "log", texto: "[simulado] srv-50052 voltou para SERVING (equivalente a health on).", cor: "azul" });
        } else {
          s2.saude = "NOT_SERVING";
          s2.atrasoMs = 0;
          emitir({ tipo: "log", texto: "[simulado] srv-50052 marcado como NOT_SERVING (equivalente a health off).", cor: "amarelo" });
        }
      } else if (nome === "queda") {
        if (s2.saude === "FORA") {
          s2.saude = "SERVING";
          s2.atrasoMs = 0;
          s2.proximoNumero = 1;
          s2.historico = [];
          emitir({ tipo: "log", texto: "[simulado] srv-50052 voltou ao ar (contador reiniciado em #1).", cor: "azul" });
        } else {
          s2.saude = "FORA";
          s2.atrasoMs = 0;
          emitir({ tipo: "log", texto: "[simulado] srv-50052 parado (Health Check vai receber UNAVAILABLE).", cor: "vermelho" });
        }
      } else if (nome === "deadline") {
        if (s2.atrasoMs > 0) {
          s2.atrasoMs = 0;
          emitir({ tipo: "log", texto: "[simulado] srv-50052 atraso = 0 ms (normalizado).", cor: "azul" });
        } else {
          s2.saude = "SERVING";
          s2.atrasoMs = 5000;
          emitir({ tipo: "log", texto: "[simulado] srv-50052 com atraso 5000 ms (prazo do cliente: 3 s).", cor: "vermelho" });
        }
      } else if (nome === "nenhum") {
        var ambosFora = s1.saude !== "SERVING" && s2.saude !== "SERVING";
        if (ambosFora) {
          normalizar();
          return;
        }
        s1.saude = "NOT_SERVING";
        s1.atrasoMs = 0;
        s2.saude = "FORA";
        s2.atrasoMs = 0;
        emitir({ tipo: "log", texto: "[simulado] Nenhum servidor saudável: srv-50051 NOT_SERVING e srv-50052 FORA.", cor: "vermelho" });
      }
      emitirEstado();
      atualizarBotoesCenario();
    }

    function normalizar(silencioso) {
      estado.servidores.forEach(function (s) {
        if (s.saude === "FORA") {
          s.proximoNumero = 1;
          s.historico = [];
        }
        s.saude = "SERVING";
        s.atrasoMs = 0;
      });
      if (!silencioso) {
        emitir({ tipo: "log", texto: "[simulado] Todos os servidores voltaram para SERVING com atraso 0 ms.", cor: "azul" });
      }
      emitirEstado();
      atualizarBotoesCenario();
      if (!silencioso && !(auto && auto.ligado())) {
        guiaTravaAte = 0;
        guiaPesoAtual = 0;
        mostrarGuia({
          passo: 3, totalPassos: 4, cor: "verde", peso: 3, duracao: 2600,
          titulo: "Servidores normalizados",
          texto: "srv-50051 e srv-50052 voltaram para SERVING com atraso 0 ms. O rodízio volta a distribuir as próximas tarefas entre as duas instâncias.",
          conceito: "Recuperação automática no rodízio",
          codigo: "TelaCliente.escolherServidor · Health.Check → SERVING"
        }, { forcar: true, fecharComando: true });
      }
    }

    function flags() {
      var s1 = estado.servidores[0];
      var s2 = estado.servidores[1];
      return {
        not_serving: s2.saude === "NOT_SERVING" && s1.saude === "SERVING",
        queda: s2.saude === "FORA" && s1.saude === "SERVING",
        deadline: s2.atrasoMs > 0 && s2.saude === "SERVING",
        nenhum: s1.saude !== "SERVING" && s2.saude !== "SERVING",
        algumaFalha: s1.saude !== "SERVING" || s2.saude !== "SERVING" || s1.atrasoMs > 0 || s2.atrasoMs > 0
      };
    }

    function iniciar(motivo) {
      if (ativo) return;
      ativo = true;
      atualizarModoUI("simulado");
      emitir({ tipo: "log", texto: motivo, cor: "azul" });
      emitir({ tipo: "lista", servidores: ["srv-50051", "srv-50052"], historico: true });
      emitir({ tipo: "log", texto: "Serviço de nomes informou 2 servidor(es) e o serviço de histórico.", cor: "azul" });
      emitirEstado();
      timerVigiar = setInterval(emitirEstado, 1000);
    }

    return {
      iniciar: iniciar,
      acao: acao,
      alternarCenario: alternarCenario,
      definirServidor: definirServidor,
      apontarProximo: apontarProximo,
      normalizar: normalizar,
      flags: flags,
      ativo: function () { return ativo; }
    };
  })();

  // ============================================= MODO AUTOMÁTICO (PASSOS 1–9)
  // Executa os 9 testes da disciplina passo a passo:
  //   Espaço pausa/continua · → avança/pula · Esc para · A liga/desliga.
  var auto = (function () {
    var ligado = false;
    var pausado = false;
    var vez = 0;
    var passoAtual = 0;
    var soUm = false;           // true: roda só um teste (botões da barra TESTES)
    var resolverConfirmar = null;
    var resolverPularEspera = null;
    var resolverDeadlineVisto = null;
    var CANCELADO = { cancelado: true };

    function vivo(minha) {
      if (!ligado || minha !== vez) throw CANCELADO;
    }

    function dormir(ms, minha) {
      return new Promise(function (resolve, reject) {
        var falta = ms;
        var antes = Date.now();
        (function tick() {
          if (!ligado || minha !== vez) return reject(CANCELADO);
          var agora = Date.now();
          if (!pausado) falta -= (agora - antes);
          antes = agora;
          if (falta <= 0 && !pausado) return resolve();
          setTimeout(tick, Math.max(30, Math.min(120, falta || 80)));
        })();
      });
    }

    function esperarFila(minha) {
      return reprodutor.esperarVazio().then(function () { vivo(minha); });
    }

    function enviarAcaoAuto(nome, tipo, entrada, minha) {
      vivo(minha);
      if (modo === "simulado" || simulador.ativo()) {
        return simulador.acao(nome, tipo || "CALCULO", entrada || "5")
          .then(function () { vivo(minha); return esperarFila(minha); });
      }
      dispararAcao(nome, tipo || "CALCULO", entrada || "5");
      // Dá um breve respiro para o primeiro evento SSE entrar na fila, depois espera drenar
      return dormir(nome === "conc20" ? 500 : 320, minha).then(function () {
        return esperarFila(minha);
      });
    }

    function saudeDe(evEstado, idx) {
      if (!evEstado || !Array.isArray(evEstado.servidores) || !evEstado.servidores[idx]) return "";
      return evEstado.servidores[idx].saude;
    }

    /* No modo AO VIVO, mostra o comando exato e espera o `estado` confirmar a mudança (ou Pular). */
    function esperarConsoleAoVivo(opts, minha) {
      vivo(minha);
      if (opts.condicao && ultimoEstadoRecebido && opts.condicao(ultimoEstadoRecebido)) {
        return Promise.resolve("ok");
      }
      $("auto-status").textContent = "aguardando console…";
      mostrarGuia(opts.guia, {
        forcarAuto: true,
        comando: {
          rotulo: "AGUARDANDO AÇÃO NO NETBEANS",
          acao: opts.acao,
          voltar: opts.voltar,
          acoesAuto: true,
          comConfirmar: !!opts.comConfirmar
        }
      });

      return new Promise(function (resolve, reject) {
        var encerrado = false;
        function terminar(resultado) {
          if (encerrado) return;
          encerrado = true;
          var idx = ouvintesEstado.indexOf(aoEstado);
          if (idx >= 0) ouvintesEstado.splice(idx, 1);
          resolverConfirmar = null;
          resolverPularEspera = null;
          resolverDeadlineVisto = null;
          fecharComandoGuia();
          $("auto-status").textContent = pausado ? "pausado" : "executando";
          if (!ligado || minha !== vez) reject(CANCELADO);
          else resolve(resultado);
        }

        function aoEstado(est) {
          if (!ligado || minha !== vez) return terminar("cancel");
          if (opts.condicao && opts.condicao(est)) terminar("ok");
        }

        ouvintesEstado.push(aoEstado);
        resolverConfirmar = function () { terminar("confirmado"); };
        resolverPularEspera = function () { terminar("pulado"); };
        if (opts.aguardarDeadline) {
          resolverDeadlineVisto = function () { terminar("deadline"); };
        }
      });
    }

    var PASSOS = [
      {
        num: 1, cor: "indigo",
        titulo: "Registro no serviço de nomes",
        texto: "As duas instâncias (srv-50051 e srv-50052) e o serviço bônus ServicoHistorico se registram no ServicoNomes (:50050) assim que sobem.",
        observar: "Aresta 1 (registro) ligando as instâncias e o histórico ao mapa synchronized do ServicoNomes.",
        conceito: "Service Registry (NomesService.Registrar)",
        codigo: "ServidorCloudForge.iniciar (passo 2) · NomesServiceImpl.registrar (sync)",
        rodar: function (minha) {
          if (simulador.ativo()) simulador.normalizar(true);
          var p1 = viajarPonto({
            fio: "reg-srv", cor: COR.indigo, r: 6.5, dur: vel().lista, rotulo: "Registrar",
            aoChegar: function () { ativarNo($("no-nomes"), "indigo", 700); }
          });
          var p2 = viajarPonto({
            fio: "reg-hist", cor: COR.azul, r: 5.5, dur: Math.round(vel().lista * 1.15),
            aoChegar: function () { ativarNo($("no-nomes"), "azul", 600); }
          });
          return Promise.all([p1, p2]).then(function () {
            vivo(minha);
            return dormir(vel().leituraAuto, minha);
          });
        }
      },
      {
        num: 2, cor: "azul",
        titulo: "Descoberta da lista de servidores",
        texto: "O cliente consulta Listar() na porta 50050, cria canais e stubs uma única vez e substitui a lista imutável volatile inteira.",
        observar: "Aresta 2 (lista) indo do Cliente ao ServicoNomes e trazendo srv-50051, srv-50052 e historico.",
        conceito: "Descoberta dinâmica + canais reutilizados + lista volatile",
        codigo: "TelaCliente.atualizarLista · List.copyOf(nova)",
        rodar: function (minha) {
          return enviarAcaoAuto("atualizar", "CALCULO", "5", minha)
            .then(function () { return dormir(vel().lista + vel().leituraAuto, minha); });
        }
      },
      {
        num: 3, cor: "indigo",
        titulo: "Round Robin (Alternar 6)",
        texto: "Cada envio avança o ponteiro circular uma única vez dentro de avancarIndice() synchronized e faz o Health Check fora do bloqueio.",
        observar: "O chip avancarIndice() pisca em índigo e as 6 tarefas alternam 50051, 50052, 50051, 50052…",
        conceito: "Round Robin manual + região crítica curta",
        codigo: "TelaCliente.avancarIndice (sync) · TelaCliente.escolherServidor",
        rodar: function (minha) {
          return enviarAcaoAuto("rr6", "CALCULO", "5", minha)
            .then(function () { return dormir(vel().leituraAuto, minha); });
        }
      },
      {
        num: 4, cor: "ambar",
        titulo: "Health Check: NOT_SERVING",
        texto: "srv-50052 muda seu status para NOT_SERVING. O cliente detecta no Health.Check, pula srv-50052 e envia tudo para srv-50051; depois ele volta ao rodízio.",
        observar: "Ponto âmbar voltando de srv-50052 com NOT_SERVING, contador 'puladas' subindo e recuperação ao voltar para SERVING.",
        conceito: "Health Check padrão (grpc.health.v1.Health)",
        codigo: "ServidorCloudForge.iniciar (HealthStatusManager) · TelaCliente.escolherServidor",
        rodar: function (minha) {
          var self = this;
          if (simulador.ativo()) {
            simulador.definirServidor(1, { saude: "NOT_SERVING", atrasoMs: 0 });
            simulador.apontarProximo(1);
            adicionarLog("[automático] srv-50052 → NOT_SERVING (equivalente a health off).", "amarelo");
            return dormir(600, minha)
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () {
                vivo(minha);
                simulador.definirServidor(1, { saude: "SERVING" });
                adicionarLog("[automático] srv-50052 → SERVING (equivalente a health on).", "azul");
                return dormir(500, minha);
              })
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () { return dormir(vel().leituraAuto, minha); });
          }

          // AO VIVO: aguarda health off real -> envia -> aguarda health on real -> envia
          return esperarConsoleAoVivo({
            guia: self,
            acao: "No console do srv-50052, digite: health off",
            voltar: "O painel detecta automaticamente quando srv-50052 virar NOT_SERVING.",
            condicao: function (est) { return saudeDe(est, 1) === "NOT_SERVING"; }
          }, minha).then(function (r) {
            if (r === "pulado") return;
            return enviarAcaoAuto("enviar", "CALCULO", "5", minha)
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () {
                return esperarConsoleAoVivo({
                  guia: self,
                  acao: "Agora digite no console do srv-50052: health on",
                  voltar: "Aguardando srv-50052 voltar para SERVING.",
                  condicao: function (est) { return saudeDe(est, 1) === "SERVING"; }
                }, minha);
              })
              .then(function (r2) {
                if (r2 === "pulado") return;
                return enviarAcaoAuto("enviar", "CALCULO", "5", minha)
                  .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); });
              });
          }).then(function () { return dormir(vel().leituraAuto, minha); });
        }
      },
      {
        num: 5, cor: "vermelho",
        titulo: "Queda de servidor e retorno (#1)",
        texto: "srv-50052 para sem se desregistrar. O Health Check recebe UNAVAILABLE e desvia tudo para srv-50051. Quando srv-50052 sobe de novo, volta ao rodízio com contador em #1.",
        observar: "Cartão srv-50052 em FORA DO AR, desvio por UNAVAILABLE e reinício do contador local ao voltar.",
        conceito: "Tolerância a falhas · recuperação automática",
        codigo: "TelaCliente.escolherServidor (catch StatusRuntimeException → UNAVAILABLE)",
        rodar: function (minha) {
          var self = this;
          if (simulador.ativo()) {
            simulador.definirServidor(1, { saude: "FORA", atrasoMs: 0 });
            simulador.apontarProximo(1);
            adicionarLog("[automático] srv-50052 parado (Health Check vai receber UNAVAILABLE).", "vermelho");
            return dormir(600, minha)
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () {
                vivo(minha);
                simulador.definirServidor(1, { saude: "SERVING", atrasoMs: 0, reiniciar: true });
                simulador.apontarProximo(1);
                adicionarLog("[automático] srv-50052 reiniciado: contador local volta para #1.", "azul");
                return dormir(600, minha);
              })
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () { return dormir(vel().leituraAuto, minha); });
          }

          return esperarConsoleAoVivo({
            guia: self,
            acao: "No NetBeans, pare a aba do srv-50052 (botão quadrado vermelho)",
            voltar: "O painel detecta quando srv-50052 ficar FORA DO AR.",
            condicao: function (est) { return saudeDe(est, 1) === "FORA"; }
          }, minha).then(function (r) {
            if (r === "pulado") return;
            return enviarAcaoAuto("enviar", "CALCULO", "5", minha)
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () {
                return esperarConsoleAoVivo({
                  guia: self,
                  acao: "Suba Servidor50052.java de novo (Run File no NetBeans)",
                  voltar: "Aguardando srv-50052 voltar ao ar (SERVING).",
                  condicao: function (est) { return saudeDe(est, 1) === "SERVING"; }
                }, minha);
              })
              .then(function (r2) {
                if (r2 === "pulado") return;
                return enviarAcaoAuto("enviar", "CALCULO", "5", minha)
                  .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); });
              });
          }).then(function () { return dormir(vel().leituraAuto, minha); });
        }
      },
      {
        num: 6, cor: "vermelho",
        titulo: "Nenhum servidor saudável",
        texto: "Com as duas instâncias indisponíveis ou NOT_SERVING, o cliente testa cada uma uma única vez e devolve 'Nenhum servidor disponível' sem travar.",
        observar: "Health Check pula os dois servidores, o cartão Cliente pisca em vermelho e o log registra a falha.",
        conceito: "Falha graciosa no balanceador do cliente",
        codigo: "TelaCliente.escolherServidor → null · TelaCliente.enviarTarefa",
        rodar: function (minha) {
          var self = this;
          if (simulador.ativo()) {
            simulador.definirServidor(0, { saude: "NOT_SERVING", atrasoMs: 0 });
            simulador.definirServidor(1, { saude: "FORA", atrasoMs: 0 });
            adicionarLog("[automático] Ambos indisponíveis: srv-50051 NOT_SERVING e srv-50052 FORA.", "vermelho");
            return dormir(600, minha)
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () { return dormir(vel().leituraAuto, minha); })
              .then(function () {
                vivo(minha);
                simulador.normalizar(true);
                adicionarLog("[automático] Servidores restaurados para SERVING.", "azul");
                return dormir(450, minha);
              });
          }

          return esperarConsoleAoVivo({
            guia: self,
            acao: "Digite health off no srv-50051 e health off (ou pare) no srv-50052",
            voltar: "Aguardando nenhuma instância ficar em SERVING.",
            condicao: function (est) {
              return Array.isArray(est.servidores) && est.servidores.length > 0 &&
                est.servidores.every(function (s) { return s.saude !== "SERVING"; });
            }
          }, minha).then(function (r) {
            if (r === "pulado") return;
            return enviarAcaoAuto("enviar", "CALCULO", "5", minha)
              .then(function () {
                return esperarConsoleAoVivo({
                  guia: self,
                  acao: "Restaure os servidores (health on e/ou Run File) para continuar",
                  voltar: "Aguardando srv-50051 e srv-50052 em SERVING.",
                  condicao: function (est) {
                    return Array.isArray(est.servidores) && est.servidores.length >= 2 &&
                      est.servidores.every(function (s) { return s.saude === "SERVING"; });
                  }
                }, minha);
              });
          }).then(function () { return dormir(vel().leituraAuto, minha); });
        }
      },
      {
        num: 7, cor: "vermelho",
        titulo: "Deadline de 3 s (atraso 5000)",
        texto: "Com atraso artificial de 5 s, o Health Check ainda retorna SERVING, mas ExecutarTarefa estoura o deadline de 3 s. O servidor checa Context.current().isCancelled() e descarta a tarefa.",
        observar: "Ponto vermelho voltando com DEADLINE_EXCEEDED e o contador de srv-50052 sem aumentar.",
        conceito: "Deadline gRPC + cancelamento cooperativo",
        codigo: "TelaCliente.enviarTarefa (withDeadlineAfter 3 s) · CloudForgeServiceImpl.executarTarefa",
        rodar: function (minha) {
          var self = this;
          if (simulador.ativo()) {
            simulador.definirServidor(1, { saude: "SERVING", atrasoMs: 5000 });
            simulador.apontarProximo(1);
            adicionarLog("[automático] srv-50052 atraso = 5000 ms (prazo do cliente: 3 s).", "vermelho");
            return dormir(500, minha)
              .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); })
              .then(function () {
                vivo(minha);
                simulador.definirServidor(1, { atrasoMs: 0 });
                adicionarLog("[automático] srv-50052 atraso = 0 ms.", "azul");
                return dormir(vel().leituraAuto, minha);
              });
          }

          return esperarConsoleAoVivo({
            guia: self,
            acao: "No console do srv-50052, digite: atraso 5000",
            voltar: "Depois clique em 'Já digitei, testar' para disparar contra o servidor lento.",
            comConfirmar: true,
            aguardarDeadline: true
          }, minha).then(function (r) {
            if (r === "pulado") return;
            if (r !== "deadline") {
              return enviarAcaoAuto("enviar", "CALCULO", "5", minha)
                .then(function () { return enviarAcaoAuto("enviar", "CALCULO", "5", minha); });
            }
          }).then(function () {
            return esperarConsoleAoVivo({
              guia: self,
              acao: "Agora volte ao normal no console do srv-50052: atraso 0",
              voltar: "Clique em 'Já digitei, testar' para seguir para a Concorrência.",
              comConfirmar: true
            }, minha);
          });
        }
      },
      {
        num: 8, cor: "indigo",
        titulo: "Concorrência (20 envios simultâneos)",
        texto: "20 threads disparam ao mesmo tempo. Só avancarIndice() e registrarTarefa() são synchronized; o Health Check e o cálculo rodam em paralelo sem repetir nenhum número.",
        observar: "20 pontos correndo juntos para as duas instâncias e as tiras de números sem repetições nem saltos.",
        conceito: "Concorrência segura · região crítica mínima",
        codigo: "TelaCliente.btnVariasActionPerformed · CloudForgeServiceImpl.registrarTarefa (sync)",
        rodar: function (minha) {
          return enviarAcaoAuto("conc20", "CALCULO", "5", minha)
            .then(function () { return dormir(vel().leituraAuto + 700, minha); });
        }
      },
      {
        num: 9, cor: "azul",
        titulo: "Estado local × histórico global",
        texto: "Cada instância guarda seu próprio contador e histórico (as duas têm sua tarefa #1). O ServicoHistorico (:50060, bônus) numera todas as tarefas juntas numa sequência global única.",
        observar: "Logs azuis de Ver estado (por instância) e de Histórico global (numeração única no cartão tracejado).",
        conceito: "Estado local isolado × histórico global compartilhado",
        codigo: "CloudForgeServiceImpl.obterEstado (sync) · HistoricoServiceImpl.listar (sync)",
        rodar: function (minha) {
          return enviarAcaoAuto("estado", "CALCULO", "5", minha)
            .then(function () { return dormir(Math.round(vel().leituraAuto * 0.7), minha); })
            .then(function () { return enviarAcaoAuto("global", "CALCULO", "5", minha); })
            .then(function () { return dormir(vel().leituraAuto + 600, minha); });
        }
      }
    ];

    function atualizarUIBarra() {
      $("auto-barra").hidden = !ligado;
      $("btn-auto").setAttribute("aria-pressed", String(ligado));
      $("auto-pausa-txt").textContent = pausado ? "Continuar" : "Pausar";
      $("btn-auto-pausa").classList.toggle("pausado", pausado);
      $("auto-status").textContent = !ligado ? "" : (pausado ? "pausado" : ("passo " + (passoAtual + 1) + " de " + PASSOS.length));
    }

    function executarPasso(idx) {
      if (!ligado) return;
      if (idx >= PASSOS.length) {
        // Os 9 testes concluídos!
        ligado = false;
        pausado = false;
        atualizarUIBarra();
        fecharComandoGuia();
        mostrarGuia({
          passo: 9, totalPassos: 9, cor: "verde", peso: 9, duracao: 6000,
          titulo: "Modo automático concluído",
          texto: "Os 9 testes da disciplina foram demonstrados. Você pode usar qualquer ação manual (1–6) ou apertar A para rodar novamente.",
          conceito: "Registro, Descoberta, Rodízio, Health Check, Falhas, Deadline e Concorrência",
          codigo: "CloudForge · ServicoNomes + ServidorCloudForge + ClienteCloudForge + ServicoHistorico"
        }, { forcar: true, fecharComando: true });
        return;
      }

      var minha = ++vez;
      passoAtual = idx;
      var p = PASSOS[idx];
      atualizarUIBarra();
      fecharComandoGuia();

      mostrarGuia({
        passo: p.num,
        totalPassos: PASSOS.length,
        cor: p.cor,
        titulo: p.titulo,
        texto: p.texto,
        observar: p.observar,
        conceito: p.conceito,
        codigo: p.codigo
      }, { forcarAuto: true, fecharComando: true });

      dormir(Math.round(vel().leituraAuto * 0.55), minha)
        .then(function () { return p.rodar(minha); })
        .then(function () {
          vivo(minha);
          if (soUm) terminarUnico(p); else executarPasso(idx + 1);
        })
        .catch(function (err) {
          if (err === CANCELADO) return;
          adicionarLog("Erro no modo automático: " + (err && err.message ? err.message : String(err)), "vermelho");
        });
    }

    function terminarUnico(p) {
      ligado = false;
      soUm = false;
      atualizarUIBarra();
      marcarTeste(-1);
      mostrarGuia({
        rotulo: "Teste concluído", cor: "verde", peso: 9, duracao: 6000,
        titulo: p.titulo + " ✓",
        texto: "Teste concluído. Escolha outro teste na barra TESTES ou aperte A para rodar os 9 testes.",
        conceito: p.conceito,
        codigo: p.codigo
      }, { forcar: true, fecharComando: true });
    }

    function marcarTeste(idx) {
      document.querySelectorAll(".btn-teste").forEach(function (b) {
        b.classList.toggle("ativo", Number(b.dataset.teste) === idx);
      });
    }

    // Roda um único teste (mesmo passo do modo automático)
    function rodarTeste(idx) {
      if (ligado) { vez++; if (resolverPularEspera) resolverPularEspera(); }
      reprodutor.limpar();
      fecharComandoGuia();
      ligado = true;
      soUm = true;
      pausado = false;
      marcarTeste(idx);
      atualizarUIBarra();
      executarPasso(idx);
    }

    function ligar() {
      if (ligado) return;
      soUm = false;
      marcarTeste(-1);
      reprodutor.limpar();
      ligado = true;
      pausado = false;
      atualizarUIBarra();
      executarPasso(0);
    }

    function parar() {
      if (!ligado) return;
      ligado = false;
      soUm = false;
      marcarTeste(-1);
      pausado = false;
      vez++;
      if (resolverPularEspera) resolverPularEspera();
      reprodutor.limpar();
      fecharComandoGuia();
      atualizarUIBarra();
      renderizarTrilhaGuia(4, 2);
      $("guia-observar").hidden = true;
      mostrarGuia({
        passo: 2, totalPassos: 4, cor: "indigo", peso: 5, duracao: 2500,
        titulo: "Modo manual ativo",
        texto: "Modo automático interrompido. Use os botões 1–6 ou os cenários de falha para testar livremente.",
        conceito: "Controle manual do painel",
        codigo: "Teclas 1–6 (ações) · A (automático) · S/Esc (slides)"
      }, { forcar: true, fecharComando: true });
    }

    function alternar() {
      if (ligado) parar(); else ligar();
    }

    function alternarPausa() {
      if (!ligado) return;
      pausado = !pausado;
      atualizarUIBarra();
    }

    function proximo() {
      if (!ligado) return;
      pausado = false;
      if (resolverPularEspera) {
        resolverPularEspera();
        return;
      }
      reprodutor.limpar();
      executarPasso(passoAtual + 1);
    }

    function confirmarConsole() {
      if (resolverConfirmar) resolverConfirmar();
    }

    function pularConsole() {
      if (resolverPularEspera) resolverPularEspera();
    }

    function notificarDeadline() {
      if (resolverDeadlineVisto) resolverDeadlineVisto();
    }

    return {
      ligar: ligar,
      rodarTeste: rodarTeste,
      parar: parar,
      alternar: alternar,
      alternarPausa: alternarPausa,
      proximo: proximo,
      confirmarConsole: confirmarConsole,
      pularConsole: pularConsole,
      notificarDeadline: notificarDeadline,
      ligado: function () { return ligado; },
      pausado: function () { return pausado; },
      passoAtual: function () { return passoAtual + 1; }
    };
  })();

  // ========================================================== CONEXÃO AO VIVO
  var fonteEventos = null;
  var watchdogConexao = null;

  function iniciarConexao() {
    var naoTemPonte = /github\.io$/.test(location.hostname);
    var forcarSimulado = location.protocol === "file:" || naoTemPonte || /[?&]simulado=1\b/.test(location.search);
    if (forcarSimulado) {
      simulador.iniciar(naoTemPonte ? "Versão online (GitHub Pages): sem servidores, rodando o modelo local em modo SIMULADO. O modo AO VIVO precisa da ponte (iniciar-painel.bat)." : "Aberto sem a ponte HTTP — executando modelo local em modo SIMULADO.");
      return;
    }

    try {
      fonteEventos = new EventSource("/api/eventos");
    } catch (e) {
      simulador.iniciar("EventSource indisponível — executando em modo SIMULADO.");
      return;
    }

    watchdogConexao = setTimeout(function () {
      if (modo !== "vivo") {
        if (fonteEventos) { fonteEventos.close(); fonteEventos = null; }
        simulador.iniciar("Ponte não respondeu em /api/eventos — alternado para modo SIMULADO.");
      }
    }, 2200);

    fonteEventos.onmessage = function (msg) {
      if (watchdogConexao) {
        clearTimeout(watchdogConexao);
        watchdogConexao = null;
      }
      try {
        processarEvento(JSON.parse(msg.data));
      } catch (err) {
        // ignora linha malformada
      }
    };

    fonteEventos.onerror = function () {
      if (modo !== "vivo") {
        if (watchdogConexao) { clearTimeout(watchdogConexao); watchdogConexao = null; }
        if (fonteEventos) { fonteEventos.close(); fonteEventos = null; }
        simulador.iniciar("Sem ponte em /api/eventos — rodando em modo SIMULADO.");
      } else {
        adicionarLog("Conexão SSE oscilou; tentando reconectar à ponte...", "amarelo");
      }
    };
  }

  // ====================================================== INTERAÇÕES E BOTÕES
  var cenarioSelecionadoVivo = null;

  function atualizarBotoesCenario() {
    var btns = document.querySelectorAll(".btn-cenario");
    if (modo === "simulado") {
      var fl = simulador.flags();
      btns.forEach(function (b) {
        var c = b.dataset.cenario;
        var ligado = !!fl[c];
        b.classList.toggle("ativo", ligado && c === "not_serving");
        b.classList.toggle("ativo-erro", ligado && c !== "not_serving");
        b.setAttribute("aria-pressed", String(ligado));
        var est = $("cen-est-" + c);
        if (est) {
          if (!ligado) est.textContent = "";
          else if (c === "not_serving") est.textContent = "srv-50052 OFF";
          else if (c === "queda") est.textContent = "srv-50052 FORA";
          else if (c === "deadline") est.textContent = "atraso 5 s";
          else if (c === "nenhum") est.textContent = "2/2 fora";
        }
      });
      $("btn-normalizar").hidden = !fl.algumaFalha;
    } else {
      btns.forEach(function (b) {
        var c = b.dataset.cenario;
        var sel = cenarioSelecionadoVivo === c;
        b.classList.toggle("ativo", sel && c === "not_serving");
        b.classList.toggle("ativo-erro", sel && c !== "not_serving");
        b.setAttribute("aria-pressed", String(sel));
        var est = $("cen-est-" + c);
        if (est) est.textContent = sel ? "guia" : "";
      });
      $("btn-normalizar").hidden = true;
    }
  }

  function dispararAcao(nome, tipoOpt, entradaOpt) {
    var tipo = tipoOpt || $("sel-tipo").value;
    var entrada = entradaOpt !== undefined ? entradaOpt : $("inp-entrada").value;

    var btn = document.querySelector('.btn-acao[data-acao="' + nome + '"]');
    if (btn) {
      btn.classList.add("disparado");
      setTimeout(function () { btn.classList.remove("disparado"); }, 220);
    }

    if (modo === "simulado" || simulador.ativo()) {
      simulador.acao(nome, tipo, entrada);
      return;
    }

    if (nome === "conc20") {
      reprodutor.marcarRajadaConcorrente(3500);
      mostrarGuia({
        passo: 4, totalPassos: 4, cor: "indigo", peso: 4, duracao: 3600,
        titulo: "Concorrência: 20 envios simultâneos",
        texto: "A ponte disparou 20 threads em paralelo contra os servidores reais. Observe as tiras de números recebidos: nenhuma repetição dentro de cada instância.",
        conceito: "Exclusão mútua curta + paralelismo real",
        codigo: "PontePainel.acao (20 threads) · CloudForgeServiceImpl.registrarTarefa"
      });
    } else if (nome === "global") {
      viajarPonto({
        fio: "cli-hist", cor: COR.azul, r: 8, dur: vel().hist,
        aoChegar: function () { ativarNo($("no-historico"), "azul", 520); }
      });
    } else if (nome === "estado") {
      viajarPonto({ fio: "cli-srv-0", cor: COR.azul, r: 5.5, dur: Math.round(vel().lista * 0.7) });
      viajarPonto({ fio: "cli-srv-1", cor: COR.azul, r: 5.5, dur: Math.round(vel().lista * 0.7) });
    }

    var url = "/api/acao?nome=" + encodeURIComponent(nome)
      + "&tipo=" + encodeURIComponent(tipo)
      + "&entrada=" + encodeURIComponent(entrada);

    fetch(url, { method: "POST" }).catch(function () {
      adicionarLog("Falha ao chamar " + url + " — alternando para modo SIMULADO.", "vermelho");
      simulador.iniciar("Ponte inacessível durante a ação — modo SIMULADO ativado.");
      simulador.acao(nome, tipo, entrada);
    });
  }

  function clicarCenario(nome) {
    if (auto.ligado()) auto.parar();
    var def = CENARIOS[nome];
    if (!def) return;

    if (modo === "simulado" || simulador.ativo()) {
      simulador.alternarCenario(nome);
      var fl = simulador.flags();
      if (fl[nome]) {
        mostrarGuia({
          rotulo: def.rotulo, cor: def.cor, peso: 8, duracao: 5500,
          titulo: def.titulo, texto: def.texto, conceito: def.conceito, codigo: def.codigo
        }, { forcar: true, comando: def.comando });
      } else {
        fecharComandoGuia();
        mostrarGuia({
          passo: 3, totalPassos: 4, cor: "verde", peso: 5, duracao: 3000,
          titulo: "Cenário desativado",
          texto: "O servidor voltou ao estado normal no simulador. Clique em Alternar 6 para ver o rodízio distribuindo igualmente entre srv-50051 e srv-50052.",
          conceito: "Recuperação automática no rodízio",
          codigo: "TelaCliente.escolherServidor"
        }, { forcar: true, fecharComando: true });
      }
    } else {
      if (cenarioSelecionadoVivo === nome) {
        cenarioSelecionadoVivo = null;
        fecharComandoGuia();
      } else {
        cenarioSelecionadoVivo = nome;
        mostrarGuia({
          rotulo: def.rotulo, cor: def.cor, peso: 8, duracao: 8000,
          titulo: def.titulo, texto: def.texto, conceito: def.conceito, codigo: def.codigo
        }, { forcar: true, comando: def.comando });
      }
      atualizarBotoesCenario();
    }
  }

  // Controle de velocidade (Lento / Normal / Rápido)
  document.querySelectorAll(".btn-vel").forEach(function (btn) {
    btn.addEventListener("click", function () {
      velocidadeAtual = btn.dataset.vel;
      document.querySelectorAll(".btn-vel").forEach(function (b) {
        b.setAttribute("aria-pressed", String(b === btn));
      });
    });
  });

  // Botões do Modo Automático
  $("btn-auto").addEventListener("click", function () { auto.alternar(); });
  $("btn-auto-pausa").addEventListener("click", function () { auto.alternarPausa(); });
  $("btn-auto-proximo").addEventListener("click", function () { auto.proximo(); });
  $("btn-auto-parar").addEventListener("click", function () { auto.parar(); });
  $("btn-cmd-confirmar").addEventListener("click", function () { auto.confirmarConsole(); });
  $("btn-cmd-pular").addEventListener("click", function () { auto.pularConsole(); });

  // Botões de ação manual (interrompem automático se o usuário assumir)
  document.querySelectorAll(".btn-acao").forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (auto.ligado()) auto.parar();
      dispararAcao(btn.dataset.acao);
    });
  });

  document.querySelectorAll(".btn-cenario").forEach(function (btn) {
    btn.addEventListener("click", function () {
      clicarCenario(btn.dataset.cenario);
    });
  });

  $("btn-normalizar").addEventListener("click", function () {
    if (auto.ligado()) auto.parar();
    if (simulador.ativo()) simulador.normalizar();
  });

  $("btn-limpar").addEventListener("click", limparLog);
  $("cmd-fechar").addEventListener("click", function () {
    cenarioSelecionadoVivo = null;
    fecharComandoGuia();
    atualizarBotoesCenario();
  });

  $("sel-tipo").addEventListener("change", function () {
    var inp = $("inp-entrada");
    var atual = inp.value.trim();
    var ehPadrao = Object.keys(ENTRADA_PADRAO).some(function (k) { return ENTRADA_PADRAO[k] === atual; });
    if (ehPadrao || atual === "") {
      inp.value = ENTRADA_PADRAO[this.value] || "5";
    }
  });

  document.querySelectorAll("#nos-camada .no").forEach(function (no) {
    function abrirFicha() {
      var id = no.dataset.no;
      var f = FICHAS_NOS[id];
      if (!f) return;
      document.querySelectorAll("#nos-camada .no.selecionado").forEach(function (n) {
        n.classList.remove("selecionado");
      });
      no.classList.add("selecionado");
      mostrarGuia(f, { forcar: true, cliqueNo: true, fecharComando: !auto.ligado() });
    }
    no.addEventListener("click", abrirFicha);
    no.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        abrirFicha();
      }
    });
  });

  document.addEventListener("click", function (ev) {
    var b = ev.target.closest("button");
    if (b && ev.detail) b.blur();
  });

  // ========================================================= ATALHOS DE TECLADO
  // S: slides (#bonus) · Esc: para Automático ou volta aos slides (#bonus)
  // A: modo automático · Espaço: pausar/continuar · →: próximo passo · 1-6: ações · F: tela cheia
  var TECLAS_ACOES = {
    "1": "enviar",
    "2": "rr6",
    "3": "conc20",
    "4": "estado",
    "5": "global",
    "6": "atualizar"
  };

  function voltarAosSlides() {
    window.location.href = "apresentacao.html#bonus";
  }

  function alternarTelaCheia() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(function () {});
    } else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(function () {});
    }
  }

  document.addEventListener("keydown", function (ev) {
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
    var tag = ev.target && ev.target.tagName;
    var emCampo = tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";

    if (ev.key === "Escape") {
      if (emCampo) {
        ev.target.blur();
        return;
      }
      ev.preventDefault();
      if (auto.ligado()) {
        auto.parar();
      } else {
        voltarAosSlides();
      }
      return;
    }
    if (emCampo) return;

    if (auto.ligado()) {
      if (ev.key === " " && tag !== "BUTTON") {
        ev.preventDefault();
        auto.alternarPausa();
        return;
      }
      if (ev.key === "ArrowRight") {
        ev.preventDefault();
        auto.proximo();
        return;
      }
    }

    var k = ev.key.toLowerCase();
    if (k === "a") {
      ev.preventDefault();
      auto.alternar();
      return;
    }
    if (k === "s") {
      ev.preventDefault();
      voltarAosSlides();
      return;
    }
    if (k === "f") {
      ev.preventDefault();
      alternarTelaCheia();
      return;
    }
    if (TECLAS_ACOES[k]) {
      ev.preventDefault();
      if (auto.ligado()) auto.parar();
      dispararAcao(TECLAS_ACOES[k]);
    }
  });

  // =============================================================== INICIALIZAR
  renderizarSlot(0);
  renderizarSlot(1);
  atualizarPonteiroRodizio();
  window.__cfAuto = auto;
  iniciarConexao();
})();

// Barra TESTES: cada botão roda um teste do enunciado
document.querySelectorAll(".btn-teste").forEach(function (b) {
  b.addEventListener("click", function () {
    if (window.__cfAuto) window.__cfAuto.rodarTeste(Number(b.dataset.teste));
  });
});
