# LLM Local

Painel local (web + desktop) para ver e controlar os runtimes de IA instalados na máquina (Ollama e LM Studio; llama.cpp é reconhecido nas métricas). Tudo roda na sua máquina: nenhum dado sai dela.

- Vocabulário: [GLOSSARY.md](GLOSSARY.md)
- Arquitetura: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Decisões: [docs/adr](docs/adr)
- Design system (Reator): [design/reator/design-system.html](design/reator/design-system.html) — abra no navegador

## O que ele faz

| Aba            | O que mostra                                                                                                                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Controle**   | Cada runtime como um núcleo (anel de memória, estado ao vivo) com **Ligar/Desligar**, e a biblioteca de modelos com **Carregar/Descarregar**, filtros e uso de RAM/VRAM.                                 |
| **Desempenho** | No formato do Gerenciador de Tarefas do Windows: CPU, Memória, Disco, Rede e GPU da máquina e, em "Agente local", cada runtime (GPU, CPU, VRAM e memória dos processos dele). Gráficos dos últimos 60 s. |
| **Histórico**  | Uso por modelo (vezes carregado, tempo na memória, tempo em uso) e a linha do tempo de tudo que aconteceu, com detalhes do modelo e durações. Botão **Limpar histórico** (com confirmação).              |
| Topo (todas)   | Último evento + **Atividade** (histórico rápido com contador de novos), conexão com o daemon e RAM.                                                                                                      |

O layout ocupa a tela inteira sem rolagem em telas a partir de ~900×600; listas longas rolam dentro do próprio painel. Em telas menores a página rola normalmente.

## Uso

Requer Node 24 e Windows 11 (as métricas de GPU, disco e processos usam contadores do Windows; em outros sistemas só CPU e RAM).

```sh
npm install
npm start          # compila e sobe o daemon em http://127.0.0.1:4317 (abra no navegador)
npm run desktop    # app Electron: usa o daemon se já estiver rodando, senão inicia um
```

No desktop, fechar a janela só a esconde: o app fica na bandeja (ícone do Reator) e segue medindo métricas e histórico. **Sair**, no menu da bandeja, encerra o app e o daemon que ele iniciou. Fechar o daemon ou o app **nunca** desliga os runtimes: eles são iniciados fora da árvore de processos do daemon.

Ainda não há instalador: o pacote (NSIS + portátil, atualização automática) está decidido no [ADR-0007](docs/adr/0007-desktop-packaging-and-tray.md) e fica para quando a plataforma estiver concluída.

### Arquivos que o daemon grava

Em `%LOCALAPPDATA%\llm-local\`:

- `cache.json` — última lista completa de modelos de cada runtime (para listar mesmo com o runtime desligado).
- `activity.json` — histórico (últimos 200 eventos). Apagar o arquivo ou usar **Limpar histórico** zera o histórico.

## Desenvolvimento

```sh
npm run dev:daemon        # daemon com reload (tsx watch)
npm run dev:web           # Vite em http://localhost:5173, com proxy de /api para o daemon
npm test                  # testes unitários (core, daemon, hook e regras de apresentação)
npm run test:integration  # contra o Ollama real: liga, carrega, descarrega, desliga
npm run typecheck
npm run lint
npm run format            # Prettier
```

Cada commit passa por Husky + lint-staged (ESLint com `--max-warnings=0` e Prettier nos arquivos alterados).

Variáveis: `LLM_LOCAL_PORT` (padrão 4317), `OLLAMA_MODELS`, `LLM_LOCAL_WEB_DIR`, `LLM_LOCAL_DAEMON` (desktop).

## Estrutura

```
apps/daemon      servidor Fastify: Supervisor, métricas, histórico, API e a UI compilada
apps/web         React + Vite (lógica em hooks/, api/, logic/; visual em components/ + styles.css)
apps/desktop     Electron: janela no estilo Reator, ícone em assets/
packages/shared  esquemas zod da API (Snapshot, Action, Metrics, ActivityEvent…)
packages/core    Supervisor, Providers (Ollama, LM Studio), métricas, histórico
design/          design system Reator (HTML/CSS/JS puro, offline)
docs/            arquitetura e decisões (ADRs)
```

## Trocar o visual

A lógica fica em `apps/web/src/hooks/useDashboard.ts`, `apps/web/src/api/` e `apps/web/src/logic/` (`present.ts`, `performance.ts`, `history.ts` — regras puras, testadas). Os componentes em `apps/web/src/components/` só recebem props e disparam callbacks, e o visual inteiro está em `styles.css` com os tokens do Reator no topo. Trocar o design é trocar esses dois, sem tocar na lógica.
