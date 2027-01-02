# claude-open-research

Servidor MCP para o Claude pesquisar fontes, notícias e imagens de qualquer assunto. Feito para rodar no Render.

Ele devolve links e textos. Não baixa fotos, não faz reconhecimento facial e não cria vídeos.

## Ferramentas

| Ferramenta | O que faz | Chave |
|---|---|---|
| `search_images` | Busca livre de imagens: lugares, objetos, acontecimentos, pessoas. Prefere o Google Imagens | `SERPAPI_KEY` (Google) ou `BRAVE_API_KEY`; sem nenhuma das duas, usa o Wikimedia Commons |
| `search_case_news` | Notícias sobre um caso | `BRAVE_API_KEY` |
| `make_documentary_video_brief` | Estrutura de um vídeo documental | Nenhuma |

A busca de imagens tenta nesta ordem: Google, Brave, Wikimedia Commons. Se um falhar, passa para o próximo e diz o motivo. O resultado também traz o link da mesma busca no Google Imagens, para abrir no navegador.

O Google encerrou a API de busca própria em 1º de janeiro de 2027. Por isso os resultados do Google vêm pela [SerpApi](https://serpapi.com), que tem um plano grátis.

## Colocar no Render

1. No painel do Render, clique em **New** e em **Blueprint**, e escolha este repositório. O arquivo `render.yaml` já traz a configuração.
2. Preencha `ACCESS_KEY` com uma senha inventada, de 24 ou mais letras e números, sem símbolos.
3. `SERPAPI_KEY` liga o Google Imagens. Crie a conta em serpapi.com e copie a chave. Se não tiver, escreva `nenhuma`.
4. `BRAVE_API_KEY` é opcional. Se não tiver, escreva `nenhuma`: a busca de notícias deixa de funcionar, e a de imagens usa os outros buscadores.

Se o serviço já estiver no ar, adicione `SERPAPI_KEY` em **Environment** e salve: ele reinicia sozinho.

Configuração manual, se preferir: Node, build `npm ci`, start `npm start`.

## Ligar ao Claude

Em **Customize > Connectors**, adicione um conector personalizado com o endereço:

    https://SEU-SERVICO.onrender.com/mcp/SUA_ACCESS_KEY

Esse endereço contém a sua senha. Não publique nem compartilhe.

## Segurança

- Nenhuma chave fica neste repositório. Elas vão só em **Environment**, no Render.
- Sem a senha certa, o servidor responde 404. Há um limite de 60 chamadas por minuto.
- Se a senha vazar, troque `ACCESS_KEY` no Render e refaça o conector.

## Uso das imagens

Encontrar uma foto não dá direito de publicá-la. Confira a licença e o autor na página de origem. Investigação ou prisão não é condenação: atribua cada afirmação à fonte.
