// ==UserScript==
// @name         SOCFlow
// @namespace    somesso.socflow
// @version      0.3.14
// @description  Automação de rotinas no SOC (Pesquisa Avançada, Ficha Clínica, ASO, assinatura de PDFs)
// @author       Vinicius Farias Freitas
// @homepageURL  https://github.com/viniciusjpa/SOCFlow-releases
// @supportURL   https://github.com/viniciusjpa/SOCFlow-releases/issues
// @match        https://sistema.soc.com.br/WebSoc/*
// @grant        none
// @run-at       document-idle
// @updateURL    https://github.com/viniciusjpa/SOCFlow-releases/raw/refs/heads/main/socflow.user.js
// @downloadURL  https://github.com/viniciusjpa/SOCFlow-releases/raw/refs/heads/main/socflow.user.js
// ==/UserScript==
// Atualização automática pelo repositório público SOCFlow-releases (publicar com publicar.ps1).
// A cada alteração, aumente o @version (o Tampermonkey só atualiza para versão maior).

(function () {
  'use strict';

  // Lida do cabeçalho "@version" pelo Tampermonkey.
  const VERSAO = typeof GM_info !== 'undefined' ? GM_info.script.version : '?';
  const REPO = 'https://github.com/viniciusjpa/SOCFlow-releases';
  const INSTALAR = REPO + '/raw/refs/heads/main/socflow.user.js';
  // Mesmo arquivo, para ler a versão publicada: o endereço acima redireciona e o navegador recusa o fetch.
  const PUBLICADO = 'https://raw.githubusercontent.com/viniciusjpa/SOCFlow-releases/refs/heads/main/socflow.user.js';

  // ===================== CONFIG (edite aqui) =====================
  // Formulário SOCNET usado por várias empresas (Exame Físico Tórax, Abdômen, Exame Físico Especial).
  const FICHA_EXAME_FISICO_ABDOMEN = {
    modelo: 'CAMARADA',
    blocos: {
      'Exame Físico Tórax': ['Inspeção', 'Palpação', 'Percussão', 'Ausculta Respiratória', 'Ausculta Cardíaca'],
      'Abdômen': ['Inspeção', 'Palpação superficial e profunda', 'Percussão', 'Ausculta'],
      'Exame Físico Especial': ['Pele', 'Olhos', 'Audição', 'Voz', 'Neurológico', 'Psíquico',
        'Membros Superiores', 'Membros Inferiores'],
    },
    perguntas: ['Força Muscular'],
    secoes: ['Exame Físico', 'Abdômen'],
  };
  // Formulário SOCNET com histórico (HO/HMA/CHV/HMP), Estado Geral, textos do exame físico e Parecer
  // (Santa Cruz, Atlântica). Exames complementares e Lasègue/Romberg ficam em branco.
  const FICHA_HISTORICO_EXAME_FISICO = {
    secoes: ['HO', 'HMA', 'CHV', 'HMP'], // histórico: Nega no que estiver vazio
    respostas: {
      'Estado Geral': ['BEG (Bom Estado Geral)', 'Corado', 'Hidratado', 'Eupneico'],
      'Parecer': 'Apto para a função',
    },
    textos: {
      'Prec': 'RCR EM 2T COM BCNF S/S',
      'CPP': 'MV + EM AHT SEM RA',
      'Abd': 'FLÁCIDO E INDOLOR',
      'Coluna': 'SEM DESVIOS',
      'MMSS': 'NDN',
      'MMII': 'NDN',
    },
  };
  // Campos obrigatórios: nome no aviso -> id do campo na ficha. Estes são de SINAIS VITAIS, bloco do
  // próprio SOC, fora do formulário da empresa ("Qualdril" é a grafia do SOC).
  const CINTURA_E_QUADRIL = {
    'Perímetro Cintura': 'perimetroCintura',
    'Perímetro Quadril': 'perimetroQualdril',
  };
  const CONFIG = {
    pesquisa: {
      socnetMarcado: false,   // checkbox SOCNET marcado por padrão?
      padrao: 'Nome',         // 'Nome' ou 'CPF'
    },
    aso: {
      // Parecer: escolhe automaticamente "APTO" ou "APTO PARA FUNÇÃO" (o que a empresa oferecer).
      // true = abre a impressão sozinho após gravar. Exige permitir pop-ups de
      // sistema.soc.com.br no Chrome; com false, aperte F8 de novo para imprimir.
      imprimirAutomatico: false,
    },
    assinatura: {
      operador: 'VINICIUS FARIAS FREITAS',
      // Vazio = primeiro certificado com o nome do operador. Para fixar outro, coloque
      // o início do código (thumbprint) dele, ex.: '44DCB5E8BE'.
      certificado: '',
    },
    ficha: {
      // Medidas que não podem ficar vazias, por código da empresa (visto ao lado do nome na barra do topo).
      // Vazias, ficam com borda vermelha na edição e saem num aviso ao abrir e ao gravar. Nunca impede de gravar.
      // Para incluir uma empresa, acrescente uma linha: 'código': CINTURA_E_QUADRIL,
      obrigatorios: {
        '1677273': CINTURA_E_QUADRIL, // ADECCO RECURSOS HUMANOS - EXTERNOS
        '1379598': CINTURA_E_QUADRIL, // RAIA DROGASIL
      },
      // F7 abre a edição e preenche o que estiver vazio (nunca altera o já respondido).
      // SOCNET: cada empresa tem formulário próprio, então só as empresas listadas aqui
      // (código da empresa, visto ao lado do nome na barra do topo) são preenchidas.
      // Títulos comparados pelo início do texto, sem diferenciar maiúsculas:
      //   secoes:        seções preenchidas com a opção normal (Normal, Nega, Não,
      //                  Sem alterações, ou a opção que não é "Alterado")
      //   ignorar:       blocos (título contém) dentro dessas seções que ficam sem mexer
      //   respostas:     pergunta/bloco/seção -> opção marcada (em qualquer seção); bloco com
      //                  várias perguntas: lista com a opção de cada uma (texto completo);
      //                  null = pergunta fica em branco (não recebe a opção normal)
      //   primeiraOpcao: blocos em que se marca a 1ª opção
      //   textos:        bloco -> texto do campo (só se o campo estiver vazio)
      // Empresa fora da lista: usa a regra do modelo mais parecido (semelhancaMinima), avisando qual foi.
      // Só servem de modelo as regras com:
      //   modelo:        nome mostrado no aviso
      //   blocos:        seção -> blocos do formulário (início do título; bloco sem título: início da
      //                  1ª pergunta)
      //   perguntas:     texto (inteiro) de cada pergunta de radio desses blocos
      // Na empresa nova só é preenchido o que está nas duas listas; o resto fica em branco e sai no aviso.
      semelhancaMinima: 0.8, // parte dos blocos do modelo que a ficha precisa ter
      socnet: {
        '488207': { // SBF COMERCIO DE PRODUTOS ESPORTIVOS
          secoes: ['EXAME FÍSICO'],
          ignorar: ['OTONEUROLÓGICO'],
          primeiraOpcao: ['CONDUTA GERAL'],
        },
        '27850': { // ITAU UNIBANCO
          secoes: ['EXAME FÍSICO ESPECIAL', 'EXAMES RESPIRATÓRIOS', 'Abdomen', 'Membros Superiores'],
        },
        '1468870': { // SHPS TECNOLOGIA E SERVICOS
          secoes: ['EXAME FÍSICO REALIZADO PELO MÉDICO'],
          respostas: { 'Parecer': 'Apto' },
        },
        '342090': { // CALCENTER CALCADOS CENTROOESTE
          secoes: ['HMF'],
          respostas: {
            'Tabagismo': 'Nega',
            'Etilismo': 'Refere',
            'Outras drogas': 'Nega',
            'Atividade Física': 'Nega',
            'Parecer': 'Apto para função',
          },
          textos: {
            'Estado geral': 'BEG, LOTE, AA',
            'Inspeção geral': 'NDN',
            'Precórdio': 'RCR EM 2T COM BCNF S/ SOPROS AUSCULTADOS',
            'CPP': 'MV PRESENTE EM AHT SEM RA',
            'Abd': 'FLÁCIDO E INDOLOR',
            'Coluna': 'SEM DESVIOS',
            'MMSS': 'NDN',
            'MMII': 'VARIZES EM MMII',
          },
        },
        '2001713': FICHA_EXAME_FISICO_ABDOMEN, // CAMARADA ADM - GRUPO CAMARADA
        '156677': FICHA_EXAME_FISICO_ABDOMEN, // BMC MAQUINAS EQUIPAMENTOS PESADOS
        '2237361': FICHA_EXAME_FISICO_ABDOMEN, // SODEXO DO BRASIL COMERCIAL
        '1102617': FICHA_EXAME_FISICO_ABDOMEN, // SHOULDER INDUSTRIA E COMERCIO DE CONFECCOES
        '239236': FICHA_HISTORICO_EXAME_FISICO, // DISTRIBUIDORA DE MEDICAMENTOS SANTA CRUZ (16228)
        '66492': FICHA_HISTORICO_EXAME_FISICO, // 15334 ATLÂNTICA
        '224390': FICHA_EXAME_FISICO_ABDOMEN, // LOCALIZA RENT A CAR
        '3184': FICHA_EXAME_FISICO_ABDOMEN, // SUSE SOFTWARE SOLUTIONS BRASIL (SUSE SP)
        '773519': FICHA_EXAME_FISICO_ABDOMEN, // ELEVADORES ATLAS SCHINDLER
        '2499': { // ORACLE DO BRASIL SISTEMAS
          ...FICHA_EXAME_FISICO_ABDOMEN,
          modelo: 'Oracle',
          blocos: {
            ...FICHA_EXAME_FISICO_ABDOMEN.blocos,
            'Exame Físico Geral': ['Linguagem', 'Estado emocional: Tenso'],
          },
          perguntas: ['Força Muscular', 'Linguagem', 'Memória', 'Comportamento', 'Atenção', 'Estado emocional'],
          // Exame Físico Geral. A chave inclui a 1ª opção para não casar com o bloco "Estado emocional:"
          // da Escala de Estresse Percebido, que é resposta do funcionário.
          respostas: { 'Estado emocional: Tenso': 'Calmo' },
        },
        '1677273': { // ADECCO RECURSOS HUMANOS - EXTERNOS
          modelo: 'Adecco',
          blocos: {
            'Exame Físico Geral': ['Biotipo', 'Abdome'],
            'Exame Físico Especifico': ['Deformidades', 'Sinal de Filkeinstein'],
          },
          perguntas: ['Biotipo', 'Estado Geral', 'Mucosas', 'Hidratação', 'Cabeça e Pescoço', 'Torax', 'Ausculta Pulmonar',
            'Ausculta Cardiaca', 'Abdome', 'Membros Inferiores', 'Coluna', 'Teste de Romberg', 'Prova Index-Nariz-Index',
            'Prova Calcanhar-Joelho', 'Deformidades', 'Edemas', 'Cistos Sinovais', 'Limitação à movimentação',
            'Diminuição da força', 'Dor (Palpação/ Movimentação)', 'Sinal de Phalen', 'Sinal de Filkeinstein',
            'Sinal de Tinel', 'Teste de Gerber', 'Teste de Jobe'],
          respostas: {
            // Biotipo N, Estado Geral BEG, Mucosas, Hidratação; demais NL/Normal; Romberg Negativo.
            'Exame Físico Geral': ['N', 'BEG', 'Corada', 'Hidratado', 'NL', 'Normal', 'Negativo'],
            'Exame Físico Especifico': 'Ausente',
          },
        },
        '2217396': { // BRASANITAS EMPR BRASIL SANEAM (Carapicuíba)
          secoes: ['PREENCHIMENTO MÉDICO'],
          respostas: { 'Conclusão': 'Apto' },
        },
        '2218122': { // BRASANITAS HOSPITALAR HIGIENIZACAO E CONSERVACAO (João Moura)
          // Exame Físico, Antecedentes psiquiátricos individuais, Exame psíquico e Conclusão.
          secoes: ['PREENCHIMENTO MÉDICO'],
          respostas: {
            'Conclusão': 'Apto',
            'Inspeção Dentária': null, // NR 30 (aquaviários)
            'Teste Index': null,       // Index-Nariz e Index-Nariz-Index
            'Prova Calcanhar': null,   // Calcanhar-Joelho
          },
        },
      },
      // Padrão (não SOCNET): anamnese abaixo (se vazia) e questionário normal/nega,
      // com estas respostas fixas por pergunta (início do texto da pergunta -> opção):
      respostas: {
        'Refeições regulares': 'Sim',
        'Varizes': 'Não',
      },
      anamnesePadrao: [
        'Paciente sem queixa no momento. Nega problemas de coluna.',
        'Nega doenças crônicas. Uso de medicamentos contínuos: não',
        'Cirurgias prévias: nega',
        'DUM ',
        'Alergias: não.',
        'Nega Uso de lentes corretivas. Prática de atividade física regular: nega',
        'Tabagista: não. Etilismo: social',
      ].join('\n'),
      // Homem: remove a frase/linha que começa com "DUM".
      // Demissional: remove frases/linhas que contenham estes termos (mesmo que alteradas):
      anamneseRemoverDemissional: ['Alergi', 'Lentes corretivas', 'Atividade física', 'Tabag', 'Etilis'],
      // Tamanho (px) do campo de anamnese ao editar a ficha.
      anamneseLargura: 800,
      anamneseAltura: 150,
    },
    timeoutMs: 60000,        // espera máxima por elementos (PDF/SOCGED pode demorar)
  };
  // ===============================================================

  const LOG = '[SOCFlow]';
  const log = (...a) => console.log(LOG, ...a);

  // ---------- helpers ----------
  const visible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toUpperCase();

  /** Espera até fn() retornar algo truthy; rejeita após timeout. */
  function waitFor(fn, desc, timeout = CONFIG.timeoutMs) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      (function tick() {
        let v;
        try { v = fn(); } catch (_) { /* ignora */ }
        if (v) return resolve(v);
        if (Date.now() - t0 > timeout) return reject(new Error('Tempo esgotado esperando: ' + desc));
        setTimeout(tick, 250);
      })();
    });
  }

  /**
   * Aviso no canto da janela do topo; some sozinho (tempo conforme o tipo) ou com um clique.
   * Mostrado pela instância do SOCFlow da janela do topo: se o timer e o clique fossem
   * funções deste frame, o Chrome deixaria de executá-los quando ele recarregasse
   * (o aviso ficaria na tela até recarregar a página). Devolve o elemento do aviso.
   */
  function toast(msg, tipo = 'ok') {
    (tipo === 'erro' ? console.error : console.log)(LOG, msg);
    const topo = window.top.__socflow;
    return topo && topo.mostrarAviso && window.top !== window ? topo.mostrarAviso(msg, tipo) : mostrarAviso(msg, tipo);
  }

  /**
   * Raiz da interface do SOCFlow na janela (avisos, botão "?" e painel), num shadow root:
   * - o SOC gera os PDFs enviando ao servidor o HTML da página (htmlPostParaPdf usa
   *   document.documentElement.outerHTML), que não inclui o conteúdo de um shadow root;
   *   elementos soltos no body saíam em todas as páginas do PDF;
   * - o CSS do SOC não entra nele (o Materialize desenhava uma caixa sobre a chave liga/desliga).
   */
  function raizUI() {
    let host = document.querySelector('socflow-ui');
    if (!host) {
      host = document.createElement('socflow-ui');
      const css = document.createElement('style');
      // Sem herdar a tipografia do SOC; fora da impressão (Ctrl+P).
      css.textContent = ':host{all:initial}@media print{:host{display:none!important}}' +
        '#avisos{position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:420px;display:flex;flex-direction:column;align-items:flex-end;gap:8px}';
      const avisos = document.createElement('div'); // empilha os avisos, para um não cobrir o outro
      avisos.id = 'avisos';
      host.attachShadow({ mode: 'open' }).append(css, avisos);
      document.body.append(host);
    }
    return host.shadowRoot;
  }

  const AVISOS = {
    ok: { cor: '#2e7d32', ms: 3000 },
    atencao: { cor: '#9a5b00', ms: 30000 },
    erro: { cor: '#c62828', ms: 10000 },
    alerta: { cor: '#c62828', ms: 30000, css: 'font-size:16px;font-weight:bold;padding:16px 18px;border-left:8px solid #ffeb3b;' },
  };
  const INTERVALO_AVISOS = 2000; // avisos empilhados somem um a um, com pelo menos este intervalo (ms)

  /** `aoClicar`: o que o clique faz além de fechar (já descrito em `msg`). */
  function mostrarAviso(msg, tipo, aoClicar) {
    const { cor, ms, css = '' } = AVISOS[tipo];
    const pilha = raizUI().getElementById('avisos');
    let fim = Date.now() + ms;
    for (const f of [...pilha.children].map((a) => a.fim).sort((a, b) => a - b)) {
      if (Math.abs(fim - f) < INTERVALO_AVISOS) fim = f + INTERVALO_AVISOS;
    }
    const el = document.createElement('div');
    el.textContent = 'SOCFlow: ' + msg;
    if (!aoClicar) el.title = 'Clique para fechar';
    el.style.cssText = 'padding:10px 14px;border-radius:6px;cursor:pointer;' +
      'font:13px/1.4 sans-serif;color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.3);background:' + cor + ';' + css;
    el.fim = fim;
    el.addEventListener('click', () => { el.remove(); if (aoClicar) aoClicar(); });
    pilha.append(el);
    setTimeout(() => el.remove(), fim - Date.now());
    return el;
  }

  // Passo pendente entre recarregamentos do frame (alterar/gravar recarregam a página).
  // Expira em 30 s para que uma ação que falhou não dispare nada na próxima tela/paciente.
  const passo = {
    marcar: (chave, valor) => sessionStorage.setItem(chave, JSON.stringify({ valor, t: Date.now() })),
    consumir: (chave) => {
      const raw = sessionStorage.getItem(chave);
      sessionStorage.removeItem(chave);
      try { const p = JSON.parse(raw); return p && Date.now() - p.t < 30000 ? p.valor : null; } catch (_) { return null; }
    },
  };

  // Liga/desliga por sessão do navegador: cookie sem validade (some ao fechar o Chrome),
  // compartilhado pela janela principal, frames e abas de impressão/prontuários.
  const COOKIE = 'socflow_ativo';
  const ativo = () => document.cookie.split('; ').includes(COOKIE + '=1');
  const definirAtivo = (on) => {
    document.cookie = on ? `${COOKIE}=1; path=/WebSoc; secure` : `${COOKIE}=; path=/WebSoc; max-age=0`;
  };

  async function run(name, fn) {
    try { await fn(); } catch (e) { toast(name + ': ' + e.message, 'erro'); }
  }

  // ---------- detecção de página (por frame) ----------
  // O programa vem na query (pesqRapida) ou num <input type=hidden name=codPrg> (cad017.do etc).
  // ASO Rápido (264) e Impressão ASO usam o mesmo cad017.do: a impressão abre como aba própria (top).
  const path = location.pathname;
  const codPrg = new URLSearchParams(location.search).get('codPrg') ||
    (document.querySelector('input[name=codPrg]') || {}).value;
  const isTop = window.top === window;
  const page =
    path.includes('pesqRapida') && codPrg === '088' ? 'pesquisa' :
    path.includes('cad017.do') && isTop ? 'impressaoAso' :
    path.includes('cad017.do') && codPrg === '264' ? 'aso' :
    // Ficha Clínica (229): codPrg vem vazio ou herdado da tela anterior (ex.: 264) — vale o path.
    path.includes('cad009.do') ? 'ficha' :
    path.includes('imprimirTodosProntuarios') ? 'prontuarios' :
    path.includes('rel009!relatorio') && isTop ? 'impressaoFicha' :
    null;

  /** Link <a href="javascript:doAcao('x')"> visível. */
  const acao = (x) => [...document.querySelectorAll('a[href^="javascript:doAcao"]')]
    .find((a) => a.getAttribute('href').includes(`doAcao('${x}')`) && visible(a));

  // ---------- 088 Pesquisa Avançada ----------

  function initPesquisa() {
    const $id = (id) => document.getElementById(id);
    const radio = $id('buscaFuncionario_0'); // "Funcionário"
    if (!radio) return;
    const nome = $id('nomeFuncionario');
    if (!radio.checked) radio.click(); // libera campos (handler jQuery 'change')
    // Padrões só na tela vazia: após uma busca a página recarrega e mantém o que o usuário escolheu.
    if (!nome.value) {
      window.pesquisaAvancada.todos(); // marca ativo/inativo/pendente/afastado/férias
      $id('acessoSocnet').checked = CONFIG.pesquisa.socnetMarcado;
      const sel = $id('tipoPesquisaFuncionario');
      const opt = [...sel.options].find((o) => norm(o.text) === norm(CONFIG.pesquisa.padrao));
      if (opt) sel.value = opt.value;
    }
    if (initPesquisa.feito) { nome.focus(); return; }
    initPesquisa.feito = true;
    // Busca sem SOCNET sem resultado: marca SOCNET e busca de novo (uma vez; com SOCNET
    // marcado a condição não se repete). Na próxima busca o SOCNET volta ao padrão.
    // A busca de funcionário é AJAX (pesquisaAvancada.ajaxBuscaFuncionario): a página não
    // recarrega, então observa a tabela de resultados.
    const socnet = $id('acessoSocnet');
    const resultado = $id('fieldset-resultado-funcionario');
    let socnetAuto = false; // SOCNET marcado pelo SOCFlow (desfeito na próxima busca)
    socnet.addEventListener('change', () => { socnetAuto = false; });
    if (resultado) {
      new MutationObserver(() => {
        if (!ativo() || socnet.checked || !nome.value.trim()) return;
        const nenhum = [...resultado.querySelectorAll('td')].some((td) => norm(td.innerText) === 'NENHUM RESULTADO');
        if (!nenhum) return;
        socnet.checked = true;
        socnetAuto = true;
        toast('não encontrado — buscando com SOCNET');
        // Fora do callback da busca anterior, que ainda pode estar finalizando (blockRequest).
        setTimeout(() => acao('browse').click(), 300);
      }).observe(resultado, { childList: true, subtree: true });
    }
    // ENTER no campo nome/CPF dispara a busca (lupa "Localizar" = doAcao('browse')).
    // Captura no document para rodar antes do keydown próprio (jQuery) do campo.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.target !== nome || !nome.value.trim() || !ativo()) return;
      e.preventDefault(); e.stopPropagation();
      if (socnetAuto) { socnet.checked = CONFIG.pesquisa.socnetMarcado; socnetAuto = false; }
      acao('browse').click();
    }, true);
    nome.focus();
    log('088 pronto');
  }

  // ---------- assinatura digital (compartilhado: Impressão ASO, impressão da Ficha Clínica e Prontuários) ----------
  // Botões do assistente de assinatura (div .botaoInstalacao). O texto muda conforme a empresa
  // (no HTML o "Avançar" vem como "Assinar PDF Digitalmente"; com biometria vira "Avançar"), a classe não.
  const WIZARD = {
    capturar: ['pcBotaoIniciar', 'Capturar digital'],
    avancar: ['pcBotaoAvancar', 'Avançar'],
    gerar: ['pcBotaoProximo', 'Gerar PDF no SOCGED'],
    assinar: ['pcBotaoConcluir', 'Assinar PDF Digitalmente'],
  };
  /**
   * Botão do assistente visível e habilitado; pelo texto se a tela não usar as classes.
   * Desabilitado = classe "botaoInstalacao-gray" (atendimentoCompleto.js do SOC, enquanto um passo carrega).
   */
  const botaoWizard = (passo) => {
    const [cls, texto] = WIZARD[passo];
    const porClasse = [...document.querySelectorAll('.botaoInstalacao.' + cls)];
    const lista = porClasse.length ? porClasse : [...document.querySelectorAll('.botaoInstalacao')]
      .filter((e) => norm(e.innerText) === norm(texto));
    return lista.find((e) => visible(e) && !e.classList.contains('botaoInstalacao-gray') && !e.classList.contains('gray'));
  };

  /**
   * PDFs gerados pelo passo "Gerar PDF no SOCGED" (global `arquivoGed` do atendimentoCompleto.js).
   * Sem eles, "Assinar PDF Digitalmente" quebra no SOC (TypeError em getArquivosParaAssinaturaDigital)
   * e a janela de certificados nunca abre.
   */
  const pdfsGerados = () => {
    const a = window.arquivoGed;
    return Array.isArray(a) && a.some(Boolean);
  };

  /** Estado do assistente no console, para diagnosticar quando o SOC pula a geração do PDF. */
  function diagnosticoWizard() {
    const passos = [1, 2, 3].map((n) => {
      const p = document.querySelector('#processoCompletoConteudo .md-stepper-horizontal .passo' + n);
      return `passo${n}: ${p ? p.className : '-'}`;
    });
    const botoes = Object.keys(WIZARD).map((k) => `${k}: ${botaoWizard(k) ? 'habilitado' : '-'}`);
    log('assistente de assinatura —', passos.join(' | '), '|', botoes.join(' | '), '| arquivoGed:', window.arquivoGed);
  }

  const assistenteAberto = () => botaoWizard('capturar') || botaoWizard('avancar') || botaoWizard('gerar');

  /**
   * Abre o assistente de assinatura (botão "Capturar biometria, criar pdf e assinar digitalmente",
   * #processoCompletoAssinar — o mesmo nas três telas). Atenção: o link
   * vizinho capturaBiometriaDesktop() (5px) abre a "Captura Biométrica" antiga, não o assistente.
   */
  async function abrirAssinatura() {
    if (assistenteAberto()) return; // já aberto pelo usuário
    const b = await waitFor(() => visivelPorId('processoCompletoAssinar'),
      'botão "Capturar biometria, criar pdf e assinar"');
    b.click();
    await waitFor(assistenteAberto, 'assistente de assinatura');
  }

  /** Elemento visível com o id (a página repete ids: ex. dois #botaoInstalacaoBRy, um oculto). */
  const visivelPorId = (id) => [...document.querySelectorAll(`[id="${id}"]`)].find(visible);

  /** Gerar PDF no SOCGED → Assinar PDF Digitalmente → certificado → Iniciar Assinatura. Para aí. */
  async function gerarEAssinar(timeoutGerar = CONFIG.timeoutMs) {
    // Se o assistente já passou da geração (Assinar habilitado), não há "Gerar" para clicar.
    const gerar = await waitFor(() => botaoWizard('gerar') || botaoWizard('assinar'), '"Gerar PDF no SOCGED"', timeoutGerar);
    if (gerar === botaoWizard('gerar')) gerar.click();
    // "Assinar" só depois que o SOC terminar de gerar (fica cinza enquanto gera) e houver PDF.
    const assinar = await waitFor(() => botaoWizard('assinar'), '"Assinar PDF Digitalmente"');
    if (!await waitFor(pdfsGerados, 'PDF gerado', 5000).catch(() => false)) {
      diagnosticoWizard();
      throw new Error('o SOC liberou "Assinar" sem ter gerado o PDF — feche o assistente e tente de novo (detalhes no console)');
    }
    assinar.click();
    const combo = await waitFor(() => visivelPorId('combo_certificados'), 'lista de certificados');
    const { operador, certificado } = CONFIG.assinatura;
    const opt = [...combo.options].find((o) => certificado
      ? o.value.toUpperCase().startsWith(certificado.toUpperCase())
      : norm(o.text).startsWith(norm(operador)));
    if (!opt) throw new Error('certificado de ' + operador + ' não encontrado');
    combo.value = opt.value;
    combo.dispatchEvent(new Event('change', { bubbles: true }));
    (await waitFor(() => visivelPorId('botaoInstalacaoBRy'), '"Iniciar Assinatura"')).click();
    toast('Assinatura iniciada — digite a senha do certificado');
    // A partir daqui (senha do certificado do Windows) tudo é manual.
  }

  /** Assina a tela com a biometria já coletada na triagem (ou empresa que não usa): avança para "Gerar PDF". */
  async function assinarSemCaptura() {
    await abrirAssinatura();
    const prox = await waitFor(() => botaoWizard('avancar') || botaoWizard('gerar'), '"Avançar"');
    if (prox === botaoWizard('avancar')) prox.click();
    await gerarEAssinar();
  }

  // ---------- Impressão ASO (cad017.do em aba própria) ----------
  let asoImpresso = false;
  async function fluxoImpressaoAso() {
    // Imprime antes de assinar, para a impressora trabalhar durante a assinatura. window.print() só
    // retorna quando a janela de impressão fecha. Repetir o F8 (após um erro) não imprime de novo.
    if (!asoImpresso && !assistenteAberto()) {
      asoImpresso = true;
      window.print();
    }
    await assinarSemCaptura();
  }

  // ---------- Assinar prontuários (cad225!imprimirTodosProntuarios, aba própria) ----------
  async function fluxoProntuarios() {
    // O botão de assinar (#processoCompletoAssinar) só aparece depois que a ficha carrega.
    // Clicar de novo em "Ficha Clínica" com ela aberta a recolheria.
    if (!visivelPorId('processoCompletoAssinar')) document.getElementById('fichaClinicaC').click();
    await abrirAssinatura();
    const btn = await waitFor(() => botaoWizard('capturar') || botaoWizard('avancar'), 'janela de biometria');
    const captura = btn === botaoWizard('capturar'); // antes do clique: depois ele some/fica cinza
    btn.click();
    if (captura) {
      toast('Faça a captura da digital — o SOCFlow continua depois');
      // Captura manual (até 5 min): espera a janela "Captura Biométrica" abrir e fechar.
      const captura = () => visivelPorId('btn-cancelar-biometria');
      await waitFor(captura, 'janela de captura', 15000).catch(() => {});
      await waitFor(() => !captura(), 'captura da digital', 5 * 60000);
      // A janela fecha antes de o SOC confirmar a digital: espera o passo 1 sair de "active"
      // (confirmado, ou "Avançar" clicado por você). Não clica em "Avançar": se a confirmação
      // chegasse depois, o SOC pularia para "Assinar" sem gerar o PDF (o F8 travava assim).
      const passo1 = () => document.querySelector('#processoCompletoConteudo .md-stepper-horizontal .passo1');
      await waitFor(() => !(passo1() && passo1().classList.contains('active')) &&
        (botaoWizard('gerar') || botaoWizard('assinar')), 'confirmação da digital');
    }
    await gerarEAssinar();
  }

  // ---------- 264 ASO Rápido ----------
  // A página recarrega a cada ação (alterar/gravar), então o passo seguinte é retomado
  // pelo novo carregamento do frame via sessionStorage.
  const ASO_STEP = 'socflow.aso.step';
  const hoje = () => new Date().toLocaleDateString('pt-BR'); // dd/mm/aaaa

  function preencherAso() {
    const sel = document.getElementById('parecerAso');
    // "APTO" ou "APTO PARA FUNÇÃO" conforme a empresa — nunca "com restrições"/"inapto".
    const opt = [...sel.options].find((o) => ['APTO', 'APTO PARA FUNÇÃO'].includes(norm(o.text)));
    if (!opt) throw new Error('opção APTO não encontrada no parecer');
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const data = document.getElementById('dataEmissaoAso');
    if (data.value !== hoje()) {
      log('data de emissão', data.value, '->', hoje());
      data.value = hoje();
      data.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  function fluxoAso() {
    if (acao('save')) { // já em modo edição
      preencherAso();
      passo.marcar(ASO_STEP, 'gravado');
      acao('save').click();
    } else if (acao('alt')) {
      passo.marcar(ASO_STEP, 'alterando');
      acao('alt').click();
    } else throw new Error('botão Alterar não encontrado');
  }

  function retomarAso() {
    const step = passo.consumir(ASO_STEP);
    if (step === 'alterando' && acao('save')) run('ASO', fluxoAso);
    else if (step === 'gravado' && acao('imprimir')) {
      // O Chrome bloqueia a aba de impressão sem gesto do usuário, a menos que os
      // pop-ups de sistema.soc.com.br estejam permitidos.
      if (CONFIG.aso.imprimirAutomatico) acao('imprimir').click();
      else toast('ASO gravado — pressione F8 para imprimir');
    }
  }

  /** Valor exibido ao lado de um rótulo no modo visualização. */
  function valorExibido(rotulo) {
    const td = [...document.querySelectorAll('td')].find((t) => norm(t.innerText).startsWith(norm(rotulo)));
    return td && td.nextElementSibling ? norm(td.nextElementSibling.innerText) : '';
  }

  /** Valor ao lado de um rótulo exato (ex.: "Sexo", "Tipo"). */
  function valorDoRotulo(rotulo) {
    const td = [...document.querySelectorAll('td')].find((t) => norm(t.innerText) === norm(rotulo));
    return td && td.nextElementSibling ? norm(td.nextElementSibling.innerText) : '';
  }

  function f8Aso() {
    // Modo visualização com parecer APTO e data de hoje: F8 imprime (F8 conta como gesto do usuário).
    const pronto = !acao('save') && acao('imprimir') &&
      ['APTO', 'APTO PARA FUNÇÃO'].includes(valorExibido('Parecer')) &&
      valorExibido('Data Emissão') === hoje();
    if (pronto) acao('imprimir').click();
    else fluxoAso();
  }

  // ---------- 229 Ficha Clínica (cad009.do) ----------
  // Questionário personalizado: blocos <table class="subgrupoN"> agrupados sob linhas-título
  // de seção ("EXAME FÍSICO", "CONDUTA MÉDICA"...). Preenche só o que está vazio.
  const FICHA_STEP = 'socflow.ficha.preencher';

  /** Código da empresa da ficha aberta. */
  const empresaDaFicha = () => (document.querySelector('input[name=empresaNavegacao]') || {}).value;

  /** Título da seção a que o bloco pertence (linha anterior sem subgrupo). */
  function secaoDoBloco(t) {
    let tr = t.closest('tr');
    while (tr && (tr = tr.previousElementSibling)) {
      if (!tr.querySelector('table[class^=subgrupo]') && norm(tr.innerText)) return norm(tr.innerText);
    }
    return '';
  }

  /** Texto da opção (nós após o radio/checkbox até o próximo input). */
  function rotuloOpcao(input) {
    let t = '';
    for (let n = input.nextSibling; n && n.nodeName !== 'INPUT' && t.length < 80; n = n.nextSibling) t += n.textContent || '';
    if (t.trim()) return norm(t);
    if (input.labels && input.labels[0]) return norm(input.labels[0].innerText);
    const td = input.closest('td'); // opção sozinha numa célula
    return td && td.querySelectorAll('input').length === 1 ? norm(td.innerText) : '';
  }

  /** Ficha SOCNET = selo "SOCNET" na barra do topo. */
  const fichaSocnet = () => [...window.top.document.querySelectorAll('span')]
    .some((e) => !e.children.length && norm(e.innerText) === 'SOCNET' && visible(e));

  // Opção "normal" na ficha padrão e nas fichas SOCNET (que usam textos como "Sem alterações").
  const NORMAL_PADRAO = { radio: /^(NORMAL|NEGATIVO)/, checkbox: /^(NORMAL|NEGA)/ };
  // "Grau 5 - Normal" = força muscular (Membros, formulário da CAMARADA/BMC/Sodexo/Shoulder).
  const NORMAL_SOCNET = { radio: /^(NORMAL|NEGA|NÃO$|SEM ALTERA|GRAU 5)/, checkbox: /^(NORMAL|NEGA|NÃO$|SEM ALTERA|GRAU 5)/ };

  /** Opção normal de um grupo; num par "<descrição normal> | Alterado", a descrição. */
  function opcaoNormal(opcoes, re) {
    const alvo = opcoes.find((r) => re.test(rotuloOpcao(r)));
    if (alvo || opcoes.length !== 2) return alvo;
    const outros = opcoes.filter((r) => rotuloOpcao(r) !== 'ALTERADO');
    return outros.length === 1 ? outros[0] : undefined;
  }

  /** Marcado com resposta de verdade: "Não avaliado" (padrão de alguns formulários SOCNET) conta como vazio. */
  const respondido = (i) => i.checked && !/^NÃO AVALIADO/.test(rotuloOpcao(i));

  /**
   * Preenche o que estiver vazio num bloco (subgrupo). Bloco com uma pergunta: só se nada nele
   * estiver respondido. Bloco com várias perguntas (radios), ex. "EXAME FÍSICO" da Brasanitas:
   * cada pergunta vazia; as caixas de seleção, só se nenhuma estiver marcada.
   * Radios: resposta configurada (pela pergunta, título do bloco ou seção); sem ela, a opção
   * normal se `normal` for dado. Checkboxes: as opções normais. Nunca desmarca nada
   * (um radio "Não avaliado" é trocado pela opção normal).
   */
  function preencherBloco({ t, secao, titulo }, cont, respostas, normal) {
    const inputs = [...t.querySelectorAll('input[type=radio],input[type=checkbox]')];
    if (!inputs.length) return;
    const grupos = [...new Set(inputs.filter((i) => i.type === 'radio').map((r) => r.name))];
    const caixas = inputs.filter((i) => i.type === 'checkbox');
    // Caixas e cada grupo de radios são perguntas separadas (ex.: Membros Superiores/Inferiores:
    // caixas "Sem alterações/Dor/Edema…" + radios "Força Muscular"); uma respondida não trava as outras.
    if (grupos.length + (caixas.length ? 1 : 0) < 2 && inputs.some(respondido)) { cont.mantidos++; return; }
    let manteve = false;
    for (const nome of grupos) {
      const radios = inputs.filter((r) => r.name === nome);
      if (radios.some(respondido)) { manteve = true; continue; }
      // A pergunta fica na linha do radio ("Varizes Sim Não"), no título do bloco
      // ("Refeições regulares?") ou na seção (bloco sem título, ex.: "Parecer").
      const linha = norm(radios[0].closest('tr').innerText);
      const chave = Object.keys(respostas)
        .find((k) => [linha, titulo, secao].some((x) => x.startsWith(norm(k))));
      const alvo = chave
        ? radios.find((r) => [].concat(respostas[chave] || []).some((v) => rotuloOpcao(r) === norm(v)))
        : normal && opcaoNormal(radios, normal.radio);
      if (alvo) { alvo.click(); cont.marcados++; }
    }
    if (caixas.some(respondido)) manteve = true;
    if (manteve) cont.mantidos++;
    if (!normal || !caixas.length || caixas.some(respondido)) return;
    const normais = caixas.filter((c) => normal.checkbox.test(rotuloOpcao(c)));
    // Par "<descrição normal> | Alterado" em caixas de seleção (ex.: CAMARADA, Exame Físico).
    if (!normais.length && opcaoNormal(caixas, normal.checkbox)) normais.push(opcaoNormal(caixas, normal.checkbox));
    for (const c of normais) { c.click(); cont.marcados++; }
  }

  /** Campo de texto do bloco preenchido com `texto`, só se estiver vazio. */
  function preencherTexto({ t }, cont, texto) {
    const campo = [...t.querySelectorAll('textarea,input[type=text]')].find(visible);
    if (!campo) return;
    if (campo.value.trim()) { cont.mantidos++; return; }
    campo.value = texto;
    campo.dispatchEvent(new Event('input', { bubbles: true }));
    campo.dispatchEvent(new Event('change', { bubbles: true }));
    cont.marcados++;
  }

  const semAcento = (s) => norm(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  /** Texto da pergunta de um radio/checkbox: o que vem antes da 1ª opção na linha ('' se só há opções). */
  function textoDaPergunta(input) {
    const antes = document.createRange();
    antes.setStart(input.closest('tr'), 0);
    antes.setEndBefore(input);
    return norm(antes.toString());
  }

  /**
   * Empresa SOCNET sem regra: o modelo (regra com `blocos`) mais parecido com a ficha, ou undefined.
   * Um bloco só é o mesmo com a mesma seção e o mesmo título ("Inspeção" existe em Tórax e em Abdômen).
   * Entre os que atingem a semelhança mínima, vale o que reconhece mais blocos (o mais específico).
   * `emBranco`: perguntas do exame que o modelo não tem, em blocos novos ou dentro dos conhecidos;
   * `respostas`: as da regra, com null (não preencher) nas perguntas novas dos blocos conhecidos.
   */
  function reconhecerModelo(blocos) {
    const { socnet, semelhancaMinima } = CONFIG.ficha;
    const comeca = (texto, inicio) => semAcento(texto).startsWith(semAcento(inicio));
    const candidatos = [...new Set(Object.values(socnet))].filter((r) => r.blocos).map((regra) => {
      const esperados = Object.entries(regra.blocos).flatMap(([secao, titulos]) => titulos.map((titulo) => ({ secao, titulo })));
      const achados = esperados
        .map((e) => blocos.find((b) => comeca(b.secao, e.secao) && comeca(b.rotulo, e.titulo)))
        .filter(Boolean);
      return { regra, achados, semelhanca: achados.length / esperados.length };
    });
    log('modelos:', candidatos.map((c) => `${c.regra.modelo} ${Math.round(c.semelhanca * 100)}%`).join(', '));
    const [melhor] = candidatos.filter((c) => c.semelhanca >= semelhancaMinima)
      .sort((a, b) => b.achados.length - a.achados.length || b.semelhanca - a.semelhanca);
    if (!melhor) return undefined;

    const { regra, achados } = melhor;
    const soLetras = (s) => semAcento(s).replace(/[^A-Z0-9]+/g, ' ').trim(); // "Estado emocional:" = "Estado emocional"
    const conhecidas = new Set(regra.perguntas.map(soLetras));
    const secoes = [...Object.keys(regra.blocos), ...(regra.secoes || [])];
    const emBranco = [];
    const novas = {};
    for (const b of blocos) {
      const inputs = [...b.t.querySelectorAll('input[type=radio],input[type=checkbox]')];
      if (!inputs.length || !b.rotulo) continue;
      if (achados.includes(b)) {
        const grupos = new Set();
        for (const r of inputs.filter((i) => i.type === 'radio' && !grupos.has(i.name) && grupos.add(i.name))) {
          const texto = textoDaPergunta(r);
          if (!texto || conhecidas.has(soLetras(texto))) continue; // só opções: a pergunta é o título do bloco
          novas[norm(r.closest('tr').innerText)] = null;
          emBranco.push(texto);
        }
      } else if (secoes.some((s) => comeca(b.secao, s))) emBranco.push(b.titulo || textoDaPergunta(inputs[0]) || b.rotulo);
    }
    return { ...melhor, emBranco, respostas: { ...novas, ...regra.respostas } }; // as novas antes: vale a 1ª chave que casa
  }

  function preencherFicha() {
    const cfg = CONFIG.ficha;
    const blocos = [...document.querySelectorAll('table[class^=subgrupo]')].map((t) => ({
      t,
      secao: secaoDoBloco(t),
      titulo: norm(t.rows[0] && t.rows[0].innerText),
      rotulo: [...t.rows].map((r) => norm(r.innerText)).find(Boolean) || '', // título ou, sem ele, 1ª pergunta
    }));
    const cont = { marcados: 0, mantidos: 0 };

    if (fichaSocnet()) {
      // SOCNET (formulário da empresa): só o que a regra da empresa pede.
      const empresa = empresaDaFicha();
      const nova = !cfg.socnet[empresa];
      const modelo = nova && reconhecerModelo(blocos);
      if (nova && !modelo) {
        toast(`Empresa ${empresa} não cadastrada e a ficha não se parece com nenhum modelo: precisa de regra nova. Nada foi preenchido.`, 'atencao');
        return;
      }
      const regra = nova ? modelo.regra : cfg.socnet[empresa];
      const { secoes = [], ignorar = [], primeiraOpcao = [], textos = {} } = regra;
      const { respostas = {} } = modelo || regra;
      const comeca = (x, lista) => lista.find((k) => x.startsWith(norm(k)));
      for (const b of nova ? modelo.achados : blocos) {
        const texto = comeca(b.titulo, Object.keys(textos));
        if (texto) { preencherTexto(b, cont, textos[texto]); continue; }
        if (comeca(b.titulo, primeiraOpcao)) {
          const opcoes = [...b.t.querySelectorAll('input[type=radio],input[type=checkbox]')];
          if (opcoes.some(respondido)) cont.mantidos++;
          else if (opcoes.length) { opcoes[0].click(); cont.marcados++; }
          continue;
        }
        const normal = comeca(b.secao, secoes) && !ignorar.some((x) => b.titulo.includes(norm(x)));
        preencherBloco(b, cont, respostas, normal ? NORMAL_SOCNET : null);
      }
      if (nova) {
        const emBranco = modelo.emBranco.join('; ');
        toast(`Empresa ${empresa} não cadastrada: preenchida como ${regra.modelo} (${Math.round(modelo.semelhanca * 100)}% dos blocos). ` +
          `${cont.marcados} campo(s) preenchido(s), ${cont.mantidos} bloco(s) mantido(s). ` +
          (emBranco ? `Em branco, fora do modelo: ${emBranco}. ` : '') +
          `Confira antes de gravar. Se ficou certo, inclua a ${empresa} no modelo ${regra.modelo}.`, 'atencao');
        return;
      }
    } else {
      // Padrão (não SOCNET): anamnese padrão + todo o questionário normal/nega.
      // Anamnese: padrão se vazia; homem sem a linha "DUM"; demissional sem as linhas
      // de alergias/lentes/tabagismo (mesmo que alteradas).
      const anamnese = document.querySelector('textarea[name=anamnese]');
      if (anamnese) {
        const masculino = valorDoRotulo('Sexo') === 'MASCULINO';
        const demissional = valorDoRotulo('Tipo') === 'DEMISSIONAL';
        const texto = anamnese.value.trim() ? anamnese.value : cfg.anamnesePadrao;
        // A anamnese da triagem costuma vir num parágrafo só: filtra por frase (". ") dentro de cada linha.
        const manter = (frase) => {
          const n = norm(frase);
          if (masculino && /^DUM\b/.test(n)) return false;
          return !(demissional && cfg.anamneseRemoverDemissional.some((p) => n.includes(norm(p))));
        };
        const novo = texto.split('\n')
          .map((linha) => linha.split(/(?<=\.)\s+/).filter(manter).join(' '))
          .filter((linha, i, arr) => linha.trim() || arr.length === 1)
          .join('\n');
        if (novo !== anamnese.value) {
          anamnese.value = novo;
          anamnese.dispatchEvent(new Event('input', { bubbles: true }));
          anamnese.dispatchEvent(new Event('change', { bubbles: true }));
          cont.marcados++;
        } else cont.mantidos++;
      }
      for (const b of blocos) preencherBloco(b, cont, cfg.respostas, NORMAL_PADRAO);
    }

    if (!cont.marcados && !cont.mantidos) return; // ficha sem questionário personalizado
    toast(`Ficha: ${cont.marcados} campo(s) preenchido(s), ${cont.mantidos} bloco(s) já preenchido(s) mantido(s)`);
  }

  /**
   * Campos obrigatórios da empresa (CONFIG.ficha.obrigatorios). Vazio = sem número maior que zero. Se o SOC
   * mudar a tela e o campo não for encontrado, isso sai no aviso.
   */
  const obrigatorios = () => Object.entries(CONFIG.ficha.obrigatorios[empresaDaFicha()] || {}).map(([nome, id]) => {
    const campo = document.getElementById(id);
    return { nome: campo ? nome : nome + ' (campo não encontrado nesta tela)', campo, vazio: !campo || !/[1-9]/.test(campo.value) };
  });

  let avisoObrigatorios = null; // só um por vez
  /** Aviso com os obrigatórios vazios, no lugar do anterior; sem nenhum vazio, só tira o anterior. */
  function avisarObrigatorios(inicio) {
    if (avisoObrigatorios) avisoObrigatorios.remove();
    const vazios = obrigatorios().filter((o) => o.vazio).map((o) => o.nome).join(', ');
    avisoObrigatorios = vazios ? toast(`⚠ ${inicio}: ${vazios}`, 'alerta') : null;
  }

  /** Borda vermelha nos obrigatórios vazios (outline: não desloca a tela), atualizada enquanto se digita. */
  function destacarObrigatorios() {
    const campos = obrigatorios();
    for (const { campo, vazio } of campos) {
      if (!campo) continue;
      if (vazio) campo.style.setProperty('outline', '3px solid #d32f2f', 'important');
      else campo.style.removeProperty('outline');
      campo.addEventListener('input', destacarObrigatorios); // a mesma função não é registrada duas vezes
    }
    if (avisoObrigatorios && !campos.some((o) => o.vazio)) avisarObrigatorios();
  }

  // Ao gravar (o Ctrl+Enter clica no mesmo link) só avisa: nunca impede a gravação.
  if (page === 'ficha') {
    window.addEventListener('click', (e) => {
      if (ativo() && e.target.closest('a[href*="doAcao(\'save\')"]')) avisarObrigatorios('Gravando sem medida obrigatória nesta empresa');
    }, true);
  }

  function editarFicha() {
    const a = acao('alt');
    if (!a) return false;
    passo.marcar(FICHA_STEP, true);
    a.click();
    return true;
  }

  /** Aumenta o campo de anamnese (modo edição) para caber o texto. */
  function ajustarAnamnese() {
    const { anamneseLargura: w, anamneseAltura: h } = CONFIG.ficha;
    for (const t of document.querySelectorAll('textarea[name=anamnese]')) {
      t.style.setProperty('width', w + 'px', 'important');
      t.style.setProperty('height', h + 'px', 'important');
    }
  }

  /** Cursor no fim da anamnese (se a ficha tiver o campo), pronto para digitar. */
  function focarAnamnese() {
    const t = [...document.querySelectorAll('textarea[name=anamnese]')].find(visible);
    if (!t) return;
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
    t.scrollTop = t.scrollHeight;
  }

  function retomarFicha() {
    const pendente = passo.consumir(FICHA_STEP);
    if (!acao('save')) return;
    ajustarAnamnese();
    if (pendente) run('Ficha', () => { preencherFicha(); focarAnamnese(); });
    run('Medidas obrigatórias', () => { destacarObrigatorios(); avisarObrigatorios('Preencha, é obrigatório nesta empresa'); });
  }

  // ---------- atalhos na barra de botões ----------
  /** Pesquisa Avançada: clica no item dela no menu do SOC (na janela do topo, mesmo com o menu fechado). */
  function abrirPesquisa() {
    const item = window.top.document.querySelector('[data-link-programa][data-codprg="088"]');
    if (!item) throw new Error('programa 088 não encontrado no menu do SOC');
    item.click();
  }

  /** Ícone "Atendimento" da barra (submenu); existe na ficha, não no próprio ASO Rápido. */
  const iconeAtendimento = () => [...document.querySelectorAll('img[src*="atendimento_drop_down"]')].find(visible);

  /**
   * ASO Rápido do paciente em tela: Atendimento > ASO, na barra da ficha. (O 264 do menu lateral abre a busca,
   * sem o paciente.) O SOC cria o submenu (#divIconesOcultos) no clique do ícone; com um submenu já aberto, o
   * clique só o fecha: por isso a 2ª tentativa. Só vale item visível: fechado, ficam os itens do último submenu.
   * Abre, clica no item e fecha sem esperar nada: o navegador não chega a desenhar o submenu.
   */
  function abrirAsoDoPaciente() {
    const icone = iconeAtendimento();
    for (let i = 0; i < 2; i++) {
      icone.click();
      const aso = [...document.querySelectorAll('#divIconesOcultos a')].find((a) => norm(a.textContent) === 'ASO' && visible(a));
      if (!aso) continue;
      aso.click();
      if (visible(aso)) icone.click(); // fecha
      return;
    }
    throw new Error('item "ASO" não encontrado no menu Atendimento');
  }

  // Nome (dica ao passar o mouse), ícone do programa no SOC, ação e quando mostrar (além das condições de mostrarAtalhos).
  const ICONES = '/estatico/webcontext/icones/';
  const ATALHOS = [
    ['Busca avançada', 'loca_func.png', abrirPesquisa, () => true],
    ['ASO rápido', 'menu_novo/aso_rapi.png', abrirAsoDoPaciente, iconeAtendimento],
  ];

  /**
   * Botões de ATALHOS na 3ª célula da barra (#coluna3, vazia no SOC), separada da do botão editar para
   * evitar clique errado. Só nas telas com o editar: em edição ficam de fora, para não sair sem gravar.
   * Num shadow root pelos mesmos motivos de raizUI(). Refeitos a cada chamada (ligar/desligar).
   */
  function mostrarAtalhos() {
    for (const antigo of document.querySelectorAll('socflow-atalhos')) antigo.remove();
    const coluna = document.getElementById('coluna3');
    if (!ativo() || isTop || !coluna || !acao('alt')) return;
    const host = document.createElement('socflow-atalhos');
    const css = document.createElement('style');
    css.textContent = `:host{all:initial;display:inline-flex;gap:14px;vertical-align:middle}
      button{height:24px;padding:0 3px;border:1px solid transparent;border-radius:4px;background:none;cursor:pointer;
        font:bold 11px sans-serif;color:#2e7d32}
      button:hover,button:focus-visible{border-color:#2e7d32;background:#e8f5e9}
      img{display:block;width:22px;height:22px}
      @media print{:host{display:none}}`;
    host.attachShadow({ mode: 'open' }).append(css, ...ATALHOS.filter(([, , , mostrar]) => mostrar()).map(([nome, icone, abrir]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.title = nome;
      const img = document.createElement('img');
      img.src = ICONES + icone;
      img.alt = nome;
      b.append(img);
      b.addEventListener('click', () => run(nome, abrir));
      return b;
    }));
    coluna.append(host);
  }

  // ---------- versão publicada ----------
  /** a < b, número a número ("0.3.9" < "0.3.10"). */
  function versaoMenor(a, b) {
    const [x, y] = [a, b].map((v) => v.split('.').map(Number));
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
    }
    return false;
  }

  /** Versão publicada no GitHub (só lê o arquivo público); null se não deu para ler. */
  async function versaoPublicada() {
    try {
      const r = await fetch(PUBLICADO, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return (await r.text()).match(/@version\s+(\d[\d.]*)/)[1];
    } catch (e) {
      log('versão publicada:', e.message);
      return null;
    }
  }

  /**
   * Versão instalada no Tampermonkey, que pode ser mais nova que a desta página (VERSAO): depois de atualizar,
   * só as páginas carregadas dali em diante recebem a nova. Lê a que entra num quadro oculto com um arquivo
   * estático do SOC (um script que a página já usa, mostrado como texto). null se não deu para ler.
   */
  async function versaoInstalada() {
    const estatico = [...document.scripts].map((s) => s.src).find((u) => u.startsWith(location.origin + '/WebSoc/'));
    if (!estatico) return null;
    const quadro = document.createElement('iframe');
    quadro.hidden = true;
    quadro.src = estatico;
    raizUI().append(quadro);
    const lida = await waitFor(() => quadro.contentWindow.__socflow.versao, 'versão instalada', 5000).catch(() => null);
    quadro.remove();
    return lida;
  }

  let avisoRecarregar = null; // só um por vez
  /** Se o Tampermonkey já tem versão mais nova que a desta página, pede o F5 e devolve true. */
  async function pedirRecarga() {
    const instalada = await versaoInstalada();
    if (!instalada || !versaoMenor(VERSAO, instalada)) return false;
    document.removeEventListener('visibilitychange', aoVoltarParaAba);
    if (avisoRecarregar) avisoRecarregar.remove();
    avisoRecarregar = mostrarAviso(`a versão ${instalada} já está instalada, mas esta página ainda usa a ${VERSAO}. ` +
      'Grave o que estiver aberto e aperte F5.', 'atencao');
    return true;
  }
  /** Volta da aba de instalação: pede o F5 assim que a versão nova estiver instalada. */
  function aoVoltarParaAba() {
    if (!document.hidden) pedirRecarga();
  }

  /** Ao ligar o SOCFlow: pede o F5 se a versão nova só falta entrar na página; senão, avisa se há mais nova publicada. */
  async function verificarVersao() {
    const [publicada, pediu] = await Promise.all([versaoPublicada(), pedirRecarga()]);
    if (pediu) return;
    if (!publicada) { toast(`não foi possível verificar se há versão mais nova (instalada: ${VERSAO})`, 'atencao'); return; }
    if (!versaoMenor(VERSAO, publicada)) return;
    mostrarAviso(`⚠ versão desatualizada: instalada ${VERSAO}, disponível ${publicada}. Clique aqui para atualizar e depois aperte F5 nesta página.`,
      'alerta', () => {
        window.open(INSTALAR, '_blank', 'noopener');
        document.addEventListener('visibilitychange', aoVoltarParaAba);
      });
  }

  // ---------- automações F8 ----------
  const f8 = {
    aso: () => run('ASO', f8Aso),
    impressaoAso: () => run('Impressão ASO', fluxoImpressaoAso),
    impressaoFicha: () => run('Impressão da Ficha Clínica', assinarSemCaptura), // rel009, em aba própria: não imprime
    prontuarios: () => run('Prontuários', fluxoProntuarios),
  };

  // ---------- atalhos ----------
  // Cada frame registra sua instância em window.__socflow; o listener de qualquer
  // frame roteia o atalho para o frame cuja página sabe tratá-lo.
  const clicar = (x, nome) => () => {
    const a = acao(x);
    if (!a) return false;
    a.click();
    log(nome);
    return true;
  };
  window.__socflow = {
    versao: VERSAO,
    page,
    iniciar,
    mostrarAviso,
    f8: f8[page],
    f7: page === 'ficha' ? editarFicha : null, // F7: editar ficha clínica (+ preencher normais)
    salvar: clicar('save', 'salvar'),                             // Ctrl+Enter: gravar (qualquer tela)
  };

  function allFrames(w = window.top, acc = []) {
    acc.push(w);
    for (let i = 0; i < w.frames.length; i++) {
      try { void w.frames[i].document; allFrames(w.frames[i], acc); } catch (_) { /* cross-origin */ }
    }
    return acc;
  }

  /** Executa a ação `tipo` no primeiro frame que a trate (função que não retorne false). */
  function despachar(tipo, rotulo) {
    for (const w of allFrames()) {
      const fn = w.__socflow && w.__socflow[tipo];
      if (fn && fn() !== false) return;
    }
    toast(rotulo + ': nada a fazer nesta página', 'erro');
  }

  // No window (fase de captura): algumas telas (ex.: modal de biometria) interrompem a
  // propagação do teclado antes de chegar ao document.
  window.addEventListener('keydown', (e) => {
    if (!ativo()) {
      // F7/F8 desativados: evita a ação padrão do Chrome (F7 = navegação por cursor).
      if (e.key === 'F7' || e.key === 'F8') {
        e.preventDefault(); e.stopPropagation();
        toast('desativado — ative no botão ? (canto inferior esquerdo)', 'erro');
      }
      return;
    }
    const tipo =
      e.key === 'F8' ? 'f8' :
      e.key === 'F7' ? 'f7' :
      e.key === 'Enter' && e.ctrlKey ? 'salvar' : null;
    if (!tipo) return;
    e.preventDefault(); e.stopPropagation();
    despachar(tipo, { f8: 'F8', f7: 'F7', salvar: 'Ctrl+Enter' }[tipo]);
  }, true);

  // Clique fora do painel de ajuda o fecha. As telas do SOC ficam em iframes, cujos cliques não
  // chegam à janela do topo: a instância de cada frame avisa a de lá, que tem o painel.
  window.addEventListener('pointerdown', (e) => {
    const topo = window.top.__socflow;
    if (topo && topo.aoClicar) topo.aoClicar(e);
  }, true);

  // ---------- botão de ajuda (só na janela principal de cada aba) ----------
  function criarAjuda() {
    const AJUDA = [
      ['F8', 'Automação da tela atual:'],
      ['', '• ASO Rápido (264): Alterar → parecer APTO → data de hoje → Gravar. F8 de novo: imprimir.'],
      ['', '• Impressão ASO: imprimir a tela → Avançar → Gerar PDF no SOCGED → Assinar → certificado → Iniciar Assinatura.'],
      ['', '• Impressão da Ficha Clínica: o mesmo da Impressão ASO, sem imprimir.'],
      ['', '• Assinar prontuários: Ficha Clínica → Capturar digital (você captura) → PDF → assinatura.'],
      ['F7', 'Ficha Clínica: Alterar, preencher os campos normais vazios (não altera o que já está respondido) e deixar o cursor na anamnese. Empresa SOCNET nova: usa o modelo mais parecido e avisa para conferir.'],
      ['Ctrl+Enter', 'Gravar (qualquer tela com o botão Gravar).'],
      ['', 'Empresa com medidas obrigatórias (ex.: cintura e quadril): na edição da Ficha Clínica, as vazias ficam com borda vermelha e saem num aviso, também ao gravar. Não impede de gravar.'],
      ['Enter', 'Pesquisa Avançada (088): buscar o nome/CPF digitado. Sem resultado, busca de novo com SOCNET.'],
      ['', 'Ícones na barra das telas com o botão editar (o nome aparece ao passar o mouse): "Busca avançada" abre a Pesquisa Avançada (088); "ASO rápido", na ficha, abre o ASO (264) do mesmo colaborador. Não aparecem durante a edição.'],
      ['', 'A senha do certificado digital é sempre digitada por você.'],
      ['', 'O SOCFlow começa desligado a cada abertura do Chrome: ligue no botão acima. Ao ligar, ele avisa em vermelho se houver versão mais nova; se ela já estiver instalada, pede só o F5.'],
    ];
    const css = document.createElement('style');
    css.textContent = `
      #btn{position:fixed;left:10px;bottom:10px;z-index:2147483646;width:24px;height:24px;border-radius:50%;
        border:1px solid #9e9e9e;background:#fff;color:#555;font:bold 13px/22px sans-serif;text-align:center;cursor:pointer;
        opacity:.35;transition:opacity .15s;padding:0}
      #btn.ligado{border-color:#2e7d32;background:#2e7d32;color:#fff;opacity:.6}
      #btn:hover,#btn:focus-visible,#btn[aria-expanded=true]{opacity:1}
      #painel{position:fixed;left:10px;bottom:42px;z-index:2147483646;max-width:440px;padding:12px 14px;border-radius:8px;
        background:#fff;color:#222;font:12px/1.45 sans-serif;text-align:left;box-shadow:0 4px 16px rgba(0,0,0,.25);border:1px solid #ddd}
      #painel[hidden]{display:none}
      h2{margin:0 0 8px;font-size:13px}
      .chave{position:relative;display:inline-flex;align-items:center;gap:8px;margin:0 0 10px;padding:6px 10px;
        border:1px solid #ccc;border-radius:16px;background:#f5f5f5;color:#757575;cursor:pointer;user-select:none;font-weight:bold}
      .chave:hover{border-color:#999}
      .chave input{position:absolute;opacity:0;width:1px;height:1px;margin:0}
      .trilho{position:relative;flex:none;width:36px;height:20px;border-radius:10px;background:#bdbdbd;transition:background .15s}
      .trilho::after{content:'';position:absolute;left:2px;top:2px;width:16px;height:16px;border-radius:50%;
        background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.35);transition:left .15s}
      input:checked+.trilho{background:#2e7d32}
      input:checked+.trilho::after{left:18px}
      input:focus-visible+.trilho{outline:2px solid #1565c0;outline-offset:2px}
      .chave.ligado{border-color:#2e7d32;background:#e8f5e9;color:#2e7d32}
      table{border-collapse:collapse}
      td{padding:2px 6px 2px 0;vertical-align:top;font-size:12px;line-height:1.45}
      kbd{font:11px monospace;background:#f1f1f1;border:1px solid #ccc;border-radius:3px;padding:0 4px;white-space:nowrap}
      footer{margin-top:8px;padding-top:6px;border-top:1px solid #eee;font-size:11px;color:#666}
      a{color:#1565c0}`;

    const painel = document.createElement('div');
    painel.id = 'painel';
    painel.hidden = true;
    painel.setAttribute('role', 'dialog');
    painel.setAttribute('aria-label', 'Ajuda do SOCFlow');
    const h = document.createElement('h2');
    h.textContent = `SOCFlow v${VERSAO} — atalhos`;
    const chave = document.createElement('label');
    chave.className = 'chave';
    const caixa = document.createElement('input');
    caixa.type = 'checkbox';
    caixa.setAttribute('role', 'switch');
    const trilho = document.createElement('span');
    trilho.className = 'trilho';
    const estado = document.createElement('span');
    chave.append(caixa, trilho, estado);
    const tabela = document.createElement('table');
    for (const [tecla, texto] of AJUDA) {
      const tr = tabela.insertRow();
      const c1 = tr.insertCell();
      if (tecla) { const k = document.createElement('kbd'); k.textContent = tecla; c1.appendChild(k); }
      tr.insertCell().textContent = texto;
    }
    const rodape = document.createElement('footer');
    const link = (href, txt) => { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = txt; return a; };
    rodape.append(`Versão instalada: ${VERSAO} · `, link(REPO, 'repositório'), ' · ', link(INSTALAR, 'instalar/atualizar'));
    painel.append(h, chave, tabela, rodape);

    const btn = document.createElement('button');
    btn.id = 'btn';
    btn.type = 'button';
    btn.textContent = '?';
    const mostrarEstado = () => {
      const on = ativo();
      caixa.checked = on;
      chave.classList.toggle('ligado', on);
      estado.textContent = on ? 'SOCFlow ligado' : 'SOCFlow desligado — clique para ligar';
      btn.classList.toggle('ligado', on);
      btn.title = `SOCFlow v${VERSAO} ${on ? 'ligado' : 'desligado'} — ajuda e liga/desliga`;
      btn.setAttribute('aria-label', btn.title);
    };
    mostrarEstado();
    caixa.addEventListener('change', () => {
      definirAtivo(caixa.checked);
      mostrarEstado();
      toast(caixa.checked ? 'ligado' : 'desligado');
      for (const w of allFrames()) if (w.__socflow) w.__socflow.iniciar();
      if (caixa.checked) verificarVersao();
    });
    // Outra aba pode ter ligado/desligado: atualiza ao voltar para esta.
    window.addEventListener('focus', mostrarEstado);
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', painel.id);
    const alternar = (abrir) => {
      painel.hidden = !abrir;
      btn.setAttribute('aria-expanded', String(abrir));
    };
    btn.addEventListener('click', () => alternar(painel.hidden));
    // composedPath: fora do shadow root, e.target seria sempre o <socflow-ui>.
    window.__socflow.aoClicar = (e) => {
      if (!painel.hidden && !e.composedPath().some((n) => n === painel || n === btn)) alternar(false);
    };
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !painel.hidden) { alternar(false); btn.focus(); } });
    raizUI().append(css, painel, btn);
  }

  /** Ações ao carregar a página (ou ao ligar/desligar o SOCFlow com ela aberta). */
  function iniciar() {
    mostrarAtalhos();
    if (!ativo()) return;
    if (page === 'pesquisa') initPesquisa();
    if (page === 'aso') retomarAso();
    if (page === 'ficha') retomarFicha();
    if (page) log(`v${VERSAO} página:`, page);
  }

  if (isTop && document.body) criarAjuda();
  iniciar();
})();
