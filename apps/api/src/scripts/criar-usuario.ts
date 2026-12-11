// Cria um usuário do painel pelo terminal (ainda não há tela de cadastro).
//
//   pnpm usuario:criar --nome "Maria" --email maria@oficina.com --perfil dono --oficina-id <uuid>
//
// A senha não vem por argumento (ficaria no histórico do terminal): é pedida aqui,
// sem aparecer na tela, e confirmada.

import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { criarPoolDeConexoes } from '@oficinabot/banco';
import { lerVariavelObrigatoria } from '@oficinabot/configuracao';
import { criarUsuario, ErroDeValidacao, TAMANHO_MINIMO_DA_SENHA, validarDadosDoNovoUsuario } from '@oficinabot/core';

const INSTRUCOES_DE_USO =
  'Uso: pnpm usuario:criar --nome "Nome" --email email@exemplo.com --perfil <super_admin|dono|mecanico> [--oficina-id <uuid>]\n' +
  '--oficina-id é obrigatório para dono e mecanico e proibido para super_admin.';

const CARACTERE_ENTER = '\r';
const CARACTERE_NOVA_LINHA = '\n';
const CARACTERE_CTRL_C = '\u0003';
const CARACTERES_APAGAR = ['\u007f', '\b'];

function lerArgumentos(): { nome: string; email: string; perfil: string; oficinaId: string | null } {
  const { values: argumentos } = parseArgs({
    options: {
      nome: { type: 'string' },
      email: { type: 'string' },
      perfil: { type: 'string' },
      'oficina-id': { type: 'string' },
    },
    strict: true,
  });
  if (!argumentos.nome || !argumentos.email || !argumentos.perfil) {
    throw new ErroDeValidacao(`Informe --nome, --email e --perfil.\n${INSTRUCOES_DE_USO}`);
  }
  return {
    nome: argumentos.nome,
    email: argumentos.email,
    perfil: argumentos.perfil,
    oficinaId: argumentos['oficina-id'] ?? null,
  };
}

/** No terminal: lê sem mostrar o que é digitado. Fora dele (entrada por pipe): lê linha a linha. */
function criarLeitorDeSenha(): { perguntar: (pergunta: string) => Promise<string>; fechar: () => void } {
  const entrada = process.stdin;

  if (!entrada.isTTY) {
    const leitorDeLinhas = createInterface({ input: entrada });
    const proximasLinhas = leitorDeLinhas[Symbol.asyncIterator]();
    return {
      perguntar: async (pergunta) => {
        process.stdout.write(pergunta);
        const proximaLinha = await proximasLinhas.next();
        process.stdout.write('\n');
        return proximaLinha.done ? '' : proximaLinha.value;
      },
      fechar: () => leitorDeLinhas.close(),
    };
  }

  return {
    perguntar: (pergunta) =>
      new Promise((resolver, rejeitar) => {
        let senhaDigitada = '';
        process.stdout.write(pergunta);
        entrada.setRawMode(true);
        entrada.setEncoding('utf8');
        entrada.resume();

        const encerrarLeitura = () => {
          entrada.off('data', aoReceberTeclas);
          entrada.setRawMode(false);
          entrada.pause();
          process.stdout.write('\n');
        };

        function aoReceberTeclas(teclas: string) {
          for (const caractere of teclas) {
            if (caractere === CARACTERE_ENTER || caractere === CARACTERE_NOVA_LINHA) {
              encerrarLeitura();
              resolver(senhaDigitada);
              return;
            }
            if (caractere === CARACTERE_CTRL_C) {
              encerrarLeitura();
              rejeitar(new ErroDeValidacao('Cancelado.'));
              return;
            }
            if (CARACTERES_APAGAR.includes(caractere)) {
              senhaDigitada = [...senhaDigitada].slice(0, -1).join('');
            } else if (caractere >= ' ') {
              senhaDigitada += caractere;
            }
          }
        }

        entrada.on('data', aoReceberTeclas);
      }),
    fechar: () => {},
  };
}

async function executar(): Promise<void> {
  const dadosDosArgumentos = lerArgumentos();
  // Avisa de perfil, e-mail ou oficina errados antes de pedir a senha.
  validarDadosDoNovoUsuario(dadosDosArgumentos);

  const leitorDeSenha = criarLeitorDeSenha();
  let senha: string;
  try {
    senha = await leitorDeSenha.perguntar(`Senha (mínimo de ${TAMANHO_MINIMO_DA_SENHA} caracteres): `);
    const confirmacaoDaSenha = await leitorDeSenha.perguntar('Confirme a senha: ');
    if (senha !== confirmacaoDaSenha) {
      throw new ErroDeValidacao('As senhas não conferem.');
    }
  } finally {
    leitorDeSenha.fechar();
  }

  const pool = criarPoolDeConexoes(lerVariavelObrigatoria('DATABASE_URL'));
  try {
    const usuarioId = await criarUsuario(pool, { ...dadosDosArgumentos, senha });
    console.log(`Usuário criado. id: ${usuarioId}`);
  } finally {
    await pool.end();
  }
}

try {
  await executar();
} catch (erro) {
  // parseArgs também lança erros legíveis (argumento desconhecido, valor faltando).
  const ehErroEsperado = erro instanceof ErroDeValidacao || (erro as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  console.error(ehErroEsperado ? `Erro: ${(erro as Error).message}` : erro);
  process.exitCode = 1;
}
