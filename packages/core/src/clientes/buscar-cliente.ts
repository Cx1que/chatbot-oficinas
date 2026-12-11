import type { PoolDeConexoes } from '@oficinabot/banco';
import { ehUuid } from '../identificadores.ts';

// Isolamento por oficina: assinatura (pool, oficinaId, ...); o oficinaId entra no WHERE de todas as consultas.

export interface VeiculoDoCliente {
  id: string;
  modelo: string;
  ano: number | null;
  placa: string | null;
}

export interface ClienteComVeiculos {
  id: string;
  nome: string | null;
  telefoneWhatsapp: string | null; // nulo quando o cliente foi anonimizado (LGPD)
  criadoEm: Date;
  veiculos: VeiculoDoCliente[];
}

/**
 * Cliente da oficina com os veículos dele. Devolve null se o id não é UUID,
 * se o cliente não existe ou se é de outra oficina: os três casos são iguais para quem chama.
 */
export async function buscarClienteComVeiculos(
  pool: PoolDeConexoes,
  oficinaId: string,
  clienteId: string,
): Promise<ClienteComVeiculos | null> {
  if (!ehUuid(clienteId)) {
    return null;
  }

  const resultadoCliente = await pool.query<{
    id: string;
    nome: string | null;
    telefone_whatsapp: string;
    criado_em: Date;
    anonimizado_em: Date | null;
  }>(
    `SELECT id, nome, telefone_whatsapp, criado_em, anonimizado_em
     FROM cliente
     WHERE oficina_id = $1 AND id = $2`,
    [oficinaId, clienteId],
  );
  const cliente = resultadoCliente.rows[0];
  if (!cliente) {
    return null;
  }

  const resultadoVeiculos = await pool.query<{ id: string; modelo: string; ano: number | null; placa: string | null }>(
    `SELECT id, modelo, ano, placa
     FROM veiculo
     WHERE oficina_id = $1 AND cliente_id = $2
     ORDER BY criado_em`,
    [oficinaId, clienteId],
  );

  // Anonimizado: os dados pessoais não saem, mesmo que ainda estejam na linha.
  const foiAnonimizado = cliente.anonimizado_em !== null;
  return {
    id: cliente.id,
    nome: foiAnonimizado ? null : cliente.nome,
    telefoneWhatsapp: foiAnonimizado ? null : cliente.telefone_whatsapp,
    criadoEm: cliente.criado_em,
    veiculos: resultadoVeiculos.rows.map((veiculo) => ({
      id: veiculo.id,
      modelo: veiculo.modelo,
      ano: veiculo.ano,
      placa: foiAnonimizado ? null : veiculo.placa,
    })),
  };
}
