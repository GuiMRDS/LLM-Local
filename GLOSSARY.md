# LLM-Local

Painel local para ver e controlar os runtimes de IA instalados na máquina e os modelos que eles gerenciam, sem usar o terminal.

## Runtimes

**Runtime** (_Runtime_):
Software instalado na máquina que executa modelos e expõe uma API local, como Ollama, LM Studio ou llama.cpp server. É o termo que o usuário vê.
_Avoid_: engine, backend, servidor de IA

**Provider** (_RuntimeProvider_):
A peça do sistema que sabe falar com um tipo de Runtime. Existe um Provider por tipo de Runtime. Não é sinônimo de Runtime: o Provider é quem controla, o Runtime é o que é controlado.
_Avoid_: adapter (como termo de domínio), driver, integração

**Estado do Runtime** (_RuntimeState_):
A situação atual de um Runtime: não instalado, desligado, ligando, ligado, desligando ou em erro. "Ligado" significa que a API do Runtime responde, não importa quem o iniciou.
_Avoid_: status online/offline

**Iniciado externamente** (_externallyStarted_):
Um Runtime que está ligado sem ter sido ligado pelo Daemon (pela bandeja do sistema, pelo boot ou pelo usuário).

## Modelos

**Modelo** (_Model_):
Um modelo baixado em disco e gerenciado por um Runtime, identificado pelo par Runtime + nome do modelo.
_Avoid_: LLM (como termo genérico), arquivo, peso

**Tipo de modelo** (_ModelKind_):
Classificação de um Modelo pelo que ele produz: de chat (gera texto) ou de embedding (gera vetores).

**Instância carregada** (_LoadedInstance_):
Um Modelo que está na memória de um Runtime, pronto para uso, com seu consumo de RAM e VRAM. Hoje existe no máximo uma por Modelo.
_Avoid_: modelo ativo, modelo rodando

## Controle

**Ação** (_Action_):
Uma das operações fixas que o usuário pode pedir: ligar ou desligar um Runtime, carregar ou descarregar um Modelo. Nenhuma outra operação é executada nos Runtimes.
_Avoid_: comando

**Daemon** (_Daemon_):
O processo local que é o único dono dos Providers. A interface só vê os Runtimes por meio dele.
_Avoid_: servidor, backend, agente

**Evento de estado** (_StateEvent_):
Aviso emitido pelo Daemon sempre que o Estado de um Runtime, seus Modelos ou suas Instâncias carregadas mudam, ou quando uma Ação falha.
