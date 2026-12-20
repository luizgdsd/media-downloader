<p align="center">
  <img src="extension/icons/icon128.png" width="72" alt="">
</p>

<h1 align="center">media downloader</h1>

<p align="center">
  Baixe fotos, vídeos e GIFs do <b>Instagram</b>, <b>X</b>, <b>Reddit</b> e <b>YouTube</b> com um clique —
  sempre na maior qualidade e no formato certo.
</p>

---

Um botão de seta **↓** aparece ao lado dos botões de curtir/compartilhar de cada post. Clicou, baixou.

| Mídia | Resultado |
|---|---|
| Foto | `.png` sem perdas, resolução original (ou formato original) |
| GIF do X / Reddit | `.gif` animado de verdade (ou o `.mp4` original) |
| Vídeo | `.mp4` na maior resolução (ou no limite que você escolher) |
| YouTube / Shorts | `.mp4` com vídeo + áudio na maior qualidade |
| Galerias / carrosséis | todas as fotos de uma vez, em paralelo |

Funciona no **Chrome, Edge, Brave, Opera e Vivaldi** (Windows). Firefox: veja abaixo.

## Instalar (1 minuto)

1. Baixe o **`media-downloader-vX.Y.Z.zip`** da [última versão](../../releases/latest) e extraia.
2. Dê dois cliques em **`INSTALAR.bat`**.
   - Ele instala tudo sozinho (yt-dlp, ffmpeg, runtime JavaScript) — sem precisar de administrador.
   - Se o Windows mostrar *"O Windows protegeu o computador"*: **Mais informações → Executar assim mesmo**.
3. Uma janela guia os 3 cliques no navegador (abrir extensões → modo do desenvolvedor → carregar a pasta, com o
   caminho já copiado) e mostra **✓ Pronto** quando a extensão conectar.

> O Chrome não deixa nenhum programa instalar extensões fora da Chrome Web Store sozinho — por isso esses
> 3 cliques são feitos por você, uma única vez.

Depois disso a extensão **se atualiza sozinha**.

## Atualizações automáticas

- A extensão verifica as [Releases](../../releases) a cada 6 horas. Havendo versão nova, o helper baixa o pacote
  do GitHub, troca os arquivos e a extensão recarrega — configurações e histórico continuam.
- O **yt-dlp** é atualizado toda semana (o YouTube muda com frequência).
- Dá para desligar em **Configurações → Atualizações**, ou atualizar na hora pelo popup.

## Como funciona

- **Extensão** (`extension/`, Manifest V3): injeta os botões, encontra a mídia original de cada post e baixa.
  Converte para PNG/GIF no próprio navegador.
- **Helper** (`helper/`): um pequeno programa local usado só quando necessário — downloads do YouTube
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
- Rode o `INSTALAR.bat` também, para o helper (YouTube).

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
