# Duelo de Ganryu — 1v1 Fate Action Arena (Solo & Multiplayer Online)

Jogo de duelo 1v1 3D em Three.js + TypeScript (Miyamoto Musashi vs Sasaki Kojirou) com modo **Solo vs IA** e **Multiplayer Online PvP** (salas ao vivo em memória RAM, zero banco de dados, personagens repetidos liberados e balanceamento PvP proporcional).

## Estrutura

- `src/` — Código-fonte do jogo (Three.js, combate, HUD, lobby online, seleção PvP)
- `public/assets/` — Modelos 3D (`.glb`), áudios e artes de UI
- `server/` — Micro-servidor WebSocket em memória RAM (`index.mjs`, porta `8080`, rotas `/ws` e `/health`) + script de deploy `setup-ec2.sh`

## Rodar localmente

```bash
# 1. Instalar dependências do frontend e do servidor WebSocket
npm install
npm run server:install

# 2. Terminal 1 — Servidor Multiplayer (porta 8080)
npm run server

# 3. Terminal 2 — Jogo em dev (porta 5173, com proxy automático de /ws -> localhost:8080)
npm run dev
```

Abra duas abas em `http://localhost:5173` para testar o Multiplayer Online localmente.

## Build para AWS S3 (Frontend Estático)

```bash
npm run build
```

Faça upload de todo o conteúdo gerado dentro de `dist/` (`index.html` e `assets/`) para o seu bucket **AWS S3**.

## Rodar o Servidor na AWS EC2 (após `git clone`)

Na instância EC2 (Amazon Linux 2023 ou Ubuntu, porta TCP `8080` liberada no Security Group):

```bash
git clone <URL_DO_SEU_REPOSITORIO>
cd <NOME_DA_PASTA_CLONADA>
bash server/setup-ec2.sh
```

O script instala o Node.js (se necessário), instala `ws`, cria o serviço `systemd` (`ganryu-ws`) com reinício automático e testa `http://localhost:8080/health`.
