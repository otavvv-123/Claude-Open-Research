# claude-open-research

Servidor MCP para o Claude pesquisar fontes, notícias e imagens com informação de licença. Feito para rodar no Render.

Ele devolve links e textos. Não baixa fotos, não faz reconhecimento facial e não cria vídeos.

## Ferramentas

| Ferramenta | O que faz | Precisa da chave da Brave |
|---|---|---|
| `search_commons_person_images` | Imagens no Wikimedia Commons, com autor e licença | Não |
| `make_documentary_video_brief` | Estrutura de um vídeo documental | Não |
| `search_case_news` | Notícias sobre um caso | Sim |
| `search_public_figure_images` | Links de fotos na web e página de origem | Sim |

## Colocar no Render

1. No painel do Render, clique em **New** e em **Blueprint**, e escolha este repositório. O arquivo `render.yaml` já traz a configuração.
2. Preencha `ACCESS_KEY` com uma senha inventada, de 24 ou mais letras e números, sem símbolos.
3. `BRAVE_API_KEY` é opcional. Se não tiver, escreva `nenhuma`: só as duas ferramentas da Brave deixam de funcionar.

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
