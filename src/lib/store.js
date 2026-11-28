import { ext as chrome } from './ext.js';
// Configurações, presets e histórico ficam em chrome.storage.local (só nesta máquina).

export const DEFAULT_SETTINGS = {
  apiKey: '',
  model: 'gemini-2.5-flash',
  maxImageSide: 1280,
  jpegQuality: 0.75,
  maxImages: 12,
  mediaResolution: '',
  thinkingBudget: -1,
  temperature: 0.2,
  timeoutSec: 180,
  retries: 2,
  fallbackModels: '',
  stripSignatures: true,
  guideline: '',
  claudeUrl: 'https://claude.ai/new',
  claudeSheetHeight: 2400
};

export const BASE_INSTRUCTION = [
  'Você recebe um chamado do Movidesk em JSON compacto.',
  'Campos: ticket (numero, assunto, campos do formulário), pessoas (nome -> cliente/agente), acoes (n, tipo publica/interna/chat, autor, data, texto, anexos).',
  'Imagens seguem como anexos na mesma ordem e são citadas no texto como [img:N].',
  'Responda em português do Brasil, direto ao ponto, sem comentários sobre a própria resposta e sem nada antes ou depois do texto pedido.',
  'Quando o preset trouxer um MODELO, a resposta deve ser o modelo preenchido: mesmos rótulos, mesma ordem, mesmos textos fixos.',
  'Não use emojis nem títulos com "#". Pode usar listas com "- " e **negrito**.',
  'Use apenas o que está no chamado. Quando uma informação não existir, escreva "Não informado no chamado".'
].join('\n');

// Variáveis aceitas nas instruções dos presets, trocadas antes do envio.
export const PRESET_VARIABLES = {
  '{{saudacao}}': 'Bom dia, Boa tarde ou Boa noite, conforme a hora',
  '{{data}}': 'data de hoje (dd/mm/aaaa)',
  '{{ticket}}': 'número do ticket'
};

export const DEFAULT_PRESETS = [
  {
    id: 'checklist',
    name: 'Checklist de análise',
    actionType: 'internal',
    images: true,
    prompt: [
      'Monte o checklist de análise interna deste chamado: um trâmite curto para quem vai investigar a causa.',
      'A resposta deve ser exatamente o MODELO abaixo preenchido, com os mesmos rótulos e na mesma ordem.',
      '',
      'Regras de preenchimento:',
      '- Seja conciso. Nada de repetir a conversa: só os fatos que ajudam a achar a causa. Ignore cumprimentos, agradecimentos, pedidos de retorno e trocas sem informação.',
      '- **Cliente:** nome da empresa como aparece no chamado, " - " e o CNPJ só com números.',
      '- **Responsável:** nome e telefone do contato do cliente (só o que existir).',
      '- **Descrição do problema:** uma linha curta, no estilo "NF-e de venda | Dados da transportadora" (documento ou rotina | o que falha). Se houver mensagem de erro ou rejeição, transcreva igual.',
      '- **Análise:** frases curtas, cada uma em sua linha, sem lista:',
      '  - Uma frase com o que o cliente relatou.',
      '  - Os dados de exemplo que identificam o caso, no formato "NF-e de exemplo: número - chave/ID" (ou o equivalente: pedido, produto, usuário, data).',
      '  - O que já foi verificado no atendimento (logs, consultas, testes), uma frase por verificação. Consultas SQL e mensagens de log vão transcritas como estão.',
      '- Prints: use só os que mostram o problema ou a evidência (erro, tela, log, resultado de consulta). Ignore logos, assinaturas e prints repetidos ou sem relação. Coloque a marca [img:N] sozinha na linha logo depois da frase que o print comprova. Não descreva o print com "Evidência" nem cite o número da ação.',
      '- Não inclua lista de verificação, conclusão nem sugestões.',
      '- Não invente dados. O que não estiver no chamado fica como "Não informado no chamado".',
      '',
      'MODELO:',
      '**Cliente:** ',
      '**Responsável:** ',
      '**Descrição do problema:** ',
      '**Análise:**'
    ].join('\n')
  },
  {
    id: 'rca',
    name: 'RCA',
    actionType: 'public',
    images: true,
    prompt: [
      'Escreva a resposta de encerramento (RCA) que será enviada ao cliente neste chamado.',
      'A resposta deve ser exatamente o MODELO abaixo, preenchendo só os três campos de descrição. Mantenha os demais textos iguais, inclusive a saudação, o pedido da pesquisa e o fechamento.',
      '',
      'Regras de preenchimento:',
      '- Escreva o conteúdo na linha seguinte a cada rótulo, em um ou mais parágrafos curtos.',
      '- Descrição do incidente ou dúvida: o que o cliente relatou e onde acontecia (tela, rotina, documento).',
      '- Descrição da causa do motivo gerador do incidente: o que originou a situação, deixando claro se foi operacional (procedimento), sistêmica, regra de negócio ou de terceiro.',
      '- Descrição da solução: o que foi feito, se a solução é paliativa ou definitiva, como foi validado e a orientação para evitar ou agir caso volte a acontecer.',
      '- Linguagem clara para o cliente, sem jargão interno, sem nomes de colegas e sem citar prints.',
      '- Não invente dados. Se faltar informação para algum campo, escreva "[completar: o que falta]" para o analista preencher.',
      '',
      'MODELO:',
      '{{saudacao}}!',
      '',
      'Em análise a sua solicitação, seguem as informações relacionadas ao atendimento deste chamado.',
      '',
      '**Descrição do incidente ou dúvida:**',
      '',
      '**Descrição da causa do motivo gerador do incidente:**',
      '',
      '**Descrição da solução:**',
      '',
      'Poderia responder nossa pesquisa de satisfação? Sua avaliação e comentário é muito importante para melhorar o atendimento em nossa equipe.',
      '',
      'Se precisar da minha ajuda, estou à disposição.'
    ].join('\n')
  }
];

export function applyVariables(text, { ticket } = {}) {
  const now = new Date();
  const hour = now.getHours();
  const values = {
    '{{saudacao}}': hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite',
    '{{data}}': now.toLocaleDateString('pt-BR'),
    '{{ticket}}': ticket || ''
  };
  return Object.entries(values).reduce((s, [k, v]) => s.split(k).join(v), text);
}

const get = (keys) => chrome.storage.local.get(keys);
const set = (obj) => chrome.storage.local.set(obj);

export async function getSettings() {
  const { settings } = await get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await set({ settings: next });
  return next;
}

export async function getPresets() {
  const { presets } = await get('presets');
  return Array.isArray(presets) && presets.length ? presets : structuredClone(DEFAULT_PRESETS);
}

export async function savePresets(presets) {
  await set({ presets });
}

export async function getHistory() {
  const { history } = await get('history');
  return Array.isArray(history) ? history : [];
}

export async function addHistory(entry) {
  const list = await getHistory();
  list.unshift(entry);
  await set({ history: list.slice(0, 50) });
}

export async function clearHistory() {
  await set({ history: [] });
}

export function newId() {
  return Math.random().toString(36).slice(2, 10);
}
