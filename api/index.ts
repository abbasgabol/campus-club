import { app } from '../server/app';
export default { fetch: (request: Request) => app.fetch(request) };
