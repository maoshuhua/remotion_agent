import {createPiAgent} from './agent/agent-session.js';

let session;
try {
  session = await createPiAgent();
  const prompt = process.argv.slice(2).join(' ').trim();
  const ready = session.model?.provider === 'model-gateway';
  const missing = '请在项目 .env 或 AI_ENV_FILE 指定的文件中配置 AI_BASE_URL、AI_MODEL 和 AI_API_KEY。';
  if (!prompt) {
    console.log(ready ? 'Model: ' + session.model.id : missing);
    console.log('Pi tools:', session.getActiveToolNames().join(', '));
  } else {
    if (!ready) throw new Error(missing);
    session.subscribe(event => {
      if (event.type === 'tool_execution_start') console.error('[tool]', event.toolName);
      if (!session.planTracker.answer && event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        process.stdout.write(event.assistantMessageEvent.delta);
      }
    });
    await session.prompt(prompt);
    const last = session.planTracker.answer ?? session.agent.state.messages.at(-1);
    if (last?.errorMessage) throw new Error(last.errorMessage);
    console.log();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  session?.dispose();
}
