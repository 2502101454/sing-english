import { runServerCli } from './server.js';

// Only used inside the private Finch network. finch-compose.yaml publishes this
// listener exclusively on host 127.0.0.1; native npm start stays on loopback.
await runServerCli({ host: '0.0.0.0' });
