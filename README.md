# Ticket Resolver

Extensão do Chrome que lê o ticket aberto no Movidesk direto da página, envia um resumo compacto com as imagens para a API do Gemini e devolve o texto pronto para colar no chamado (RCA, checklist de análise ou qualquer preset que você criar).

Não usa a API do Movidesk: tudo sai do DOM da aba do ticket.

## Instalação

### Chrome (e Edge)

1. Baixe ou clone este repositório.
2. Abra `chrome://extensions` e ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione a pasta raiz do repositório.
4. Clique no ícone da extensão, depois na engrenagem, e informe a chave da API do Gemini (gerada em https://aistudio.google.com/apikey).

### Firefox (128 ou mais recente)

1. Abra `about:debugging#/runtime/this-firefox`.
2. Clique em **Carregar extensão temporária** e selecione o arquivo `firefox/manifest.json`.
3. Se o popup pedir, clique em **Permitir acesso**: no Firefox, o acesso ao Movidesk e ao Gemini pode não vir liberado na instalação.
4. Informe a chave da API do Gemini na engrenagem.

Uma extensão temporária some quando o Firefox fecha. Para mantê-la instalada, é preciso assinar o pacote pelo addons.mozilla.org (pode ser como "não listada", só para uso próprio).

### Versões Chrome e Firefox

O código é o mesmo. A pasta `firefox/` tem um manifesto próprio e uma cópia de `src/` e `icons/`. Depois de mudar qualquer coisa em `src/`, rode:

```powershell
.\scripts\sync-firefox.ps1
```

## Uso

- Abra um ticket no Movidesk e clique no ícone da extensão.
- Escolha o preset e clique em **Executar**. A chamada roda em segundo plano, então dá para fechar o popup e voltar depois.
- **Inserir no chamado** coloca o texto no editor de ação do ticket (interna ou pública, conforme o preset). O envio continua sendo feito por você, no botão do próprio Movidesk.
- O botão de expandir abre a página completa em outra guia, com: dados extraídos do ticket, o JSON exato que será enviado, edição de presets, configurações e histórico.

## Usar com o Claude (claude.ai, sem API)

A extensão não digita nem envia nada no claude.ai. Ela só prepara o conteúdo e coloca na área de transferência; colar e enviar fica com você.

1. No popup, escolha o preset e clique em **Enviar para o Claude**. O texto (regras, preset e JSON do ticket) é copiado e o claude.ai abre em uma guia nova.
2. Na guia do Claude, **Ctrl+V** para colar o texto.
3. Abra o popup de novo (ícone ou **Alt+Shift+Y**). Ele copia sozinho a imagem com os prints agrupados, cada um com a etiqueta `img:N`. Clique no campo do Claude, **Ctrl+V** e **Enter**. Se o ticket tiver muitos prints, eles vêm em mais de uma imagem: o popup mostra "Imagem 1/2" e o botão da próxima.
4. Copie a resposta do Claude, volte à aba do ticket, abra o popup, cole no campo **Cole aqui a resposta do Claude** e clique em **Inserir no chamado**.

Para não repetir as regras a cada conversa, crie um Projeto no claude.ai, cole nele o texto de **Copiar instruções do projeto** (Configurações) e coloque o link do Projeto no campo **Endereço aberto em "Enviar para o Claude"**. O atalho pode ser trocado em `chrome://extensions/shortcuts` ou, no Firefox, em Gerenciar extensões > engrenagem > Gerenciar atalhos.

## Como o envio economiza tokens

- O HTML das ações vira texto puro, sem estilos, sem linhas vazias e sem assinatura de e-mail.
- Mensagens de sistema do chat ("Entrou na conversa", fuso horário) são descartadas.
- Os campos vazios são removidos e o JSON vai minificado.
- Avatares e ícones são ignorados. Imagens repetidas são enviadas uma vez só.
- As imagens são reduzidas (lado máximo configurável, padrão 1280 px), convertidas para JPEG e enviadas em base64. No texto, cada imagem aparece como `[img:N]`, no ponto em que estava no chamado.
- Opcional: resolução baixa de imagem no modelo e orçamento de raciocínio igual a 0 (em Configurações).

A página completa mostra a estimativa de tokens antes do envio, e o resultado mostra o consumo real informado pelo Gemini.

## Presets

Cada preset tem nome, instrução, tipo de ação ao inserir e a opção de enviar ou não as imagens. Todos podem ser editados na página completa (aba Presets) e exportados ou importados em JSON.

Presets que vêm com a extensão:

- **Checklist de análise** (ação interna): trâmite curto com Cliente (empresa e CNPJ só com números), Responsável (contato e telefone), Descrição do problema em uma linha e Análise com o relato, os dados de exemplo e o que já foi verificado. Só os prints ligados ao problema, cada um logo após a frase que ele comprova.

Ao inserir no chamado, as marcas `[img:N]` da resposta (do Gemini ou colada do Claude) viram os próprios prints do ticket.
- **RCA** (ação pública): o texto de encerramento padrão para o cliente, com a descrição do incidente, a causa e a solução preenchidas.

Um bloco `MODELO:` no fim da instrução faz o Gemini devolver exatamente aquele formato, preenchido. Variáveis trocadas antes do envio: `{{saudacao}}` (Bom dia, Boa tarde ou Boa noite), `{{data}}` e `{{ticket}}`.

Se você já tinha a extensão instalada, use **Restaurar padrão** na aba Presets para carregar os modelos novos.

A **diretriz da equipe** (Configurações) é enviada como instrução de sistema em todas as chamadas. Ela fica salva só no navegador e não vai para o repositório.

## Estrutura

```
manifest.json            manifesto do Chrome
firefox/manifest.json    manifesto do Firefox (o resto da pasta é cópia gerada)
scripts/sync-firefox.ps1 copia src/ e icons/ para firefox/
src/lib/ext.js           usa browser.* no Firefox e chrome.* no Chrome
src/background.js        orquestra extração, imagens e chamada ao Gemini
src/content/movidesk.js  lê o ticket da página e insere o texto no editor
src/lib/gemini.js        payload compacto, imagens em base64, chamada à API
src/lib/claude.js        texto e folhas de prints para colar no claude.ai
src/lib/store.js         configurações, presets padrão e histórico
src/lib/format.js        markdown simples para HTML e estimativa de tokens
src/ui/                  popup e página completa
```
