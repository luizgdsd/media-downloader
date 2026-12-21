<p align="center">
  <img src="extension/icons/icon128.png" width="72" alt="">
</p>

<h1 align="center">media downloader</h1>

<p align="center">
  Baixe fotos, vídeos e GIFs do <b>Instagram</b>, <b>X</b>, <b>Reddit</b>, <b>YouTube</b> e <b>TikTok</b> com um clique —
  sempre na maior qualidade e no formato certo.
</p>

<p align="center">
  <a href="https://github.com/luizgdsd/media-downloader/releases/latest/download/media-downloader.zip"><b>⬇️ Baixar media downloader (Windows)</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/luizgdsd/media-downloader/releases/latest">todas as versões</a>
</p>

---

## ⬇️ Como baixar e instalar

1. Clique em **[Baixar o instalador](https://github.com/luizgdsd/media-downloader/releases/latest/download/media-downloader-instalador.exe)** e dê **dois cliques** no `media-downloader-instalador.exe`.
   - Se aparecer *"O Windows protegeu o computador"*: **Mais informações** → **Executar assim mesmo** (o instalador não é assinado, só isso).
2. Ele instala tudo sozinho (sem administrador) e **abre a página de extensões do seu navegador** com o caminho já copiado.
3. No navegador: ligue o **Modo do desenvolvedor** → **Carregar sem compactação** → **Ctrl+V** na barra de endereço → **Selecionar pasta**.
4. Apareceu **"Pronto!"** na janelinha? É só usar — procure a seta **↓** nos posts.

<sub>Prefere o zip? [media-downloader.zip](https://github.com/luizgdsd/media-downloader/releases/latest/download/media-downloader.zip) → botão direito → **Extrair tudo** → dois cliques em `INSTALAR.bat` dentro da pasta extraída.</sub>

Funciona no **Chrome, Edge, Brave, Opera e Vivaldi** (Windows). Depois disso a extensão **se atualiza sozinha**.

> Por que o passo 3 no navegador? O Chrome não deixa nenhum programa instalar extensões fora da Chrome Web Store
> sozinho — então isso é feito por você, uma única vez.

---

Um botão de seta **↓** aparece ao lado dos botões de curtir/compartilhar de cada post. Clicou, baixou.

| Mídia | Resultado |
|---|---|
| Foto | `.png` sem perdas, resolução original (ou formato original) |
| GIF do X / Reddit | `.gif` animado de verdade (ou o `.mp4` original) |
| Vídeo | `.mp4` na maior resolução (ou no limite que você escolher) |
| YouTube / Shorts | `.mp4` com vídeo + áudio na maior qualidade |
| TikTok | vídeo `.mp4` **sem marca d'água** na maior qualidade, direto do navegador em 1–2 s · posts de fotos: todas as imagens |
| Controles no Instagram | pausar, barra de progresso, velocidade (0.5x–2x), tela cheia e volume que **não reseta** ao passar de vídeo/reel |
| Galerias / carrosséis | todas as fotos de uma vez, em paralelo |

Funciona no **Chrome, Edge, Brave, Opera e Vivaldi** (Windows). Firefox: veja abaixo.

## Atualizações automáticas

- A extensão verifica as [Releases](../../releases) a cada 6 horas. Havendo versão nova, o helper baixa o pacote
  do GitHub, troca os arquivos e a extensão recarrega — configurações e histórico continuam.
- O **yt-dlp** é atualizado toda semana (o YouTube muda com frequência).
- Dá para desligar em **Configurações → Atualizações**, ou atualizar na hora pelo popup.

## Como funciona

- **Extensão** (`extension/`, Manifest V3): injeta os botões, encontra a mídia original de cada post e baixa.
  Converte para PNG/GIF no próprio navegador.
- **Helper** (`helper/`): um pequeno programa local usado só quando necessário — downloads do YouTube (e reserva do TikTok, se o download direto falhar)
  (yt-dlp + ffmpeg), vídeos do Reddit com áudio, pasta personalizada e atualizações. **Não fica rodando em
  segundo plano**: abre quando a extensão pede algo e fecha em seguida. Downloads longos rodam num processo
  próprio, então não são cortados se o navegador suspender a extensão.

## Configurações

Destino (Downloads/subpasta, perguntar sempre ou qualquer pasta do PC) · qualidade padrão de vídeo · codec do
YouTube (melhor qualidade ou H.264 compatível) · PNG ou formato original · GIF ou MP4 · carrossel inteiro ou só o
item visível · padrão do nome do arquivo · botões por site.

## Firefox

Baixe `media-downloader-firefox-vX.Y.Z.zip` da Release:
- Teste rápido: `about:debugging#/runtime/this-firefox` → **Carregar extensão temporária** → escolha o zip.
- Permanente: Firefox Developer Edition / Nightly / LibreWolf com `xpinstall.signatures.required = false`.
- Rode o `media-downloader-instalador.exe` também, para o helper (YouTube).

## Para desenvolvedores

```powershell
# carregar sem compactação a pasta extension\ e rodar o helper a partir do repositório
.\INSTALAR.bat -InPlace

# publicar uma versão (o GitHub Actions gera a Release e todo mundo recebe a atualização)
.\release.ps1 -Version 1.2.0 -Message "o que mudou"

# gerar a versão do Firefox localmente
.\build-firefox.ps1
```

Remover o helper: `helper\uninstall.ps1`.

## Aviso

Feito para **uso pessoal** — salvar conteúdo para ver offline. Respeite os direitos dos criadores e os termos de
uso de cada plataforma.

[MIT](LICENSE)
