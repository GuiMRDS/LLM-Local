# LLM Local

Painel local (web + desktop) para ver e controlar os runtimes de IA instalados na máquina (Ollama, LM Studio): estado, modelos baixados, modelos carregados e uso de memória, além das ações de ligar/desligar o runtime e carregar/descarregar modelos.

- Vocabulário: [GLOSSARY.md](GLOSSARY.md)
- Arquitetura e fatias: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Decisões: [docs/adr](docs/adr)

## Uso

Requer Node 24.

```sh
npm install
npm start          # compila e sobe o daemon em http://127.0.0.1:4317 (abra no navegador)
npm run desktop    # app Electron: usa o daemon se já estiver rodando, senão inicia um
```

Fechar o daemon ou o app **não** desliga os runtimes.

## Desenvolvimento

```sh
npm run dev:daemon   # daemon com reload (tsx watch)
npm run dev:web      # Vite em http://localhost:5173, com proxy de /api para o daemon
npm test             # testes unitários (adapters contra HTTP falso + CommandRunner gravador)
npm run test:integration  # contra o Ollama real: liga, carrega, descarrega, desliga
npm run typecheck
```

Variáveis: `LLM_LOCAL_PORT` (padrão 4317), `OLLAMA_MODELS`, `LLM_LOCAL_WEB_DIR`.

## Trocar o visual

A lógica fica em `apps/web/src/hooks/useDashboard.ts`, `apps/web/src/api/` e `apps/web/src/logic/present.ts`. Os componentes em `apps/web/src/components/` só recebem props e disparam callbacks: são eles que mudam para o novo design.
