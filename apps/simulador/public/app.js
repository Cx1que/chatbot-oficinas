// Página do simulador. Sem framework: o servidor manda o estado inteiro por SSE
// (/simulador/eventos) e a página redesenha a conversa.
// Textos vindos das mensagens entram sempre com textContent, nunca como HTML.

const campoPhoneNumberId = document.getElementById('campo-phone-number-id');
const campoTelefone = document.getElementById('campo-telefone');
const campoNome = document.getElementById('campo-nome');
const campoMensagem = document.getElementById('campo-mensagem');
const opcaoStatusAutomaticos = document.getElementById('opcao-status-automaticos');
const listaDeMensagens = document.getElementById('lista-de-mensagens');
const tituloConversa = document.getElementById('titulo-conversa');
const estadoConexao = document.getElementById('estado-conexao');
const textoWebhook = document.getElementById('texto-webhook');

const CHAVE_DOS_CAMPOS = 'simulador-oficinabot-campos';
const ICONES_DE_STATUS = { enviada: '✓', entregue: '✓✓', lida: '✓✓' };

let ultimoEstado = { mensagens: [], opcoes: { statusAutomaticos: true }, urlDoWebhook: '' };

function carregarCamposSalvos() {
  const camposSalvos = JSON.parse(localStorage.getItem(CHAVE_DOS_CAMPOS) ?? '{}');
  campoPhoneNumberId.value = camposSalvos.phoneNumberId ?? 'simulador-oficina-1';
  campoTelefone.value = camposSalvos.telefone ?? '5511999990000';
  campoNome.value = camposSalvos.nome ?? 'Cliente do simulador';
}

function salvarCampos() {
  localStorage.setItem(
    CHAVE_DOS_CAMPOS,
    JSON.stringify({ phoneNumberId: campoPhoneNumberId.value, telefone: campoTelefone.value, nome: campoNome.value }),
  );
  desenharConversa();
}

function dadosDoRemetente() {
  return { phoneNumberId: campoPhoneNumberId.value.trim(), telefone: campoTelefone.value.trim(), nome: campoNome.value.trim() };
}

async function enviarComoCliente(mensagem) {
  const remetente = dadosDoRemetente();
  if (!remetente.phoneNumberId || !remetente.telefone) {
    alert('Preencha o phone_number_id da oficina e o telefone do cliente.');
    return;
  }
  const resposta = await fetch('/simulador/mensagens', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...remetente, ...mensagem }),
  });
  if (!resposta.ok) {
    const corpo = await resposta.json().catch(() => ({}));
    alert(corpo.mensagem ?? `O simulador recusou a mensagem (HTTP ${resposta.status})`);
  }
}

function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

function formatarHorario(horarioIso) {
  return new Date(horarioIso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function desenharBotoes(mensagem, item) {
  const caixaDeBotoes = criarElemento('div', 'botoes-da-mensagem');
  for (const botao of mensagem.botoes) {
    const elementoBotao = criarElemento('button', 'botao-interativo', botao.titulo);
    elementoBotao.type = 'button';
    elementoBotao.addEventListener('click', () =>
      enviarComoCliente({ tipo: 'resposta_botao', idDaOpcao: botao.id, tituloDaOpcao: botao.titulo, idDaMensagemDoBot: mensagem.whatsappMessageId }),
    );
    caixaDeBotoes.append(elementoBotao);
  }
  item.append(caixaDeBotoes);
}

function desenharLista(mensagem, item) {
  const botaoDaLista = criarElemento('button', 'botao-interativo', `☰ ${mensagem.lista.textoDoBotao}`);
  botaoDaLista.type = 'button';
  const caixaDeLinhas = criarElemento('div', 'linhas-da-lista');
  caixaDeLinhas.hidden = true;
  botaoDaLista.addEventListener('click', () => {
    caixaDeLinhas.hidden = !caixaDeLinhas.hidden;
  });

  for (const secao of mensagem.lista.secoes) {
    caixaDeLinhas.append(criarElemento('div', 'titulo-secao', secao.titulo));
    for (const linha of secao.linhas) {
      const elementoLinha = criarElemento('button', 'botao-interativo linha-da-lista', linha.titulo);
      elementoLinha.type = 'button';
      if (linha.descricao) {
        elementoLinha.append(criarElemento('span', 'descricao-linha', linha.descricao));
      }
      elementoLinha.addEventListener('click', () =>
        enviarComoCliente({
          tipo: 'resposta_lista',
          idDaOpcao: linha.id,
          tituloDaOpcao: linha.titulo,
          descricaoDaOpcao: linha.descricao,
          idDaMensagemDoBot: mensagem.whatsappMessageId,
        }),
      );
      caixaDeLinhas.append(elementoLinha);
    }
  }
  item.append(botaoDaLista, caixaDeLinhas);
}

function desenharMensagem(mensagem) {
  const ehDoCliente = mensagem.autor === 'cliente';
  const webhookRecusou = ehDoCliente && mensagem.respostaDoWebhook && !mensagem.respostaDoWebhook.aceita;
  const item = criarElemento('li', `mensagem ${ehDoCliente ? 'do-cliente' : 'do-bot'}${webhookRecusou ? ' com-erro' : ''}`);
  item.append(criarElemento('div', 'texto-mensagem', mensagem.texto));

  if (mensagem.botoes) desenharBotoes(mensagem, item);
  if (mensagem.lista) desenharLista(mensagem, item);

  const rodape = criarElemento('div', 'rodape-mensagem', formatarHorario(mensagem.horario));
  if (!ehDoCliente && mensagem.statusDeEntrega) {
    const status = criarElemento('span', `status-entrega ${mensagem.statusDeEntrega}`, ` ${ICONES_DE_STATUS[mensagem.statusDeEntrega]}`);
    status.title = mensagem.statusDeEntrega;
    rodape.append(status);
  }
  if (ehDoCliente && !mensagem.respostaDoWebhook) {
    rodape.append(' · enviando…');
  }
  item.append(rodape);

  if (webhookRecusou) {
    item.append(criarElemento('div', 'erro-webhook', `Webhook recusou: ${mensagem.respostaDoWebhook.detalhe}`));
  }
  return item;
}

function desenharConversa() {
  const { phoneNumberId, telefone } = dadosDoRemetente();
  tituloConversa.textContent = `Conversa de ${telefone || '?'} com a oficina ${phoneNumberId || '?'}`;
  const mensagensDaConversa = ultimoEstado.mensagens.filter(
    (mensagem) => mensagem.phoneNumberId === phoneNumberId && mensagem.telefone === telefone,
  );
  listaDeMensagens.replaceChildren(...mensagensDaConversa.map(desenharMensagem));
  listaDeMensagens.scrollTop = listaDeMensagens.scrollHeight;
}

function conectarAtualizacoes() {
  const fonteDeEventos = new EventSource('/simulador/eventos');
  fonteDeEventos.onopen = () => {
    estadoConexao.textContent = 'conectado';
    estadoConexao.classList.remove('desconectado');
  };
  fonteDeEventos.onerror = () => {
    estadoConexao.textContent = 'desconectado (tentando de novo…)';
    estadoConexao.classList.add('desconectado');
  };
  fonteDeEventos.onmessage = (evento) => {
    ultimoEstado = JSON.parse(evento.data);
    opcaoStatusAutomaticos.checked = ultimoEstado.opcoes.statusAutomaticos;
    textoWebhook.textContent = `Webhook: ${ultimoEstado.urlDoWebhook}`;
    desenharConversa();
  };
}

document.getElementById('formulario-envio').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const texto = campoMensagem.value;
  if (!texto.trim()) return;
  campoMensagem.value = '';
  await enviarComoCliente({ tipo: 'texto', texto });
});

document.getElementById('botao-limpar').addEventListener('click', () => fetch('/simulador/limpar', { method: 'POST' }));

opcaoStatusAutomaticos.addEventListener('change', () =>
  fetch('/simulador/opcoes', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ statusAutomaticos: opcaoStatusAutomaticos.checked }),
  }),
);

for (const campo of [campoPhoneNumberId, campoTelefone, campoNome]) {
  campo.addEventListener('change', salvarCampos);
}

carregarCamposSalvos();
conectarAtualizacoes();
