import type { Logger } from "../logger.js";
export interface Message { to: string; subject: string; text: string }
export interface Mailer { send(m: Message): Promise<void> }
/** IMPLEMENTATION STATUS: STUB. Prints emails for local development. Refused in production by config. */
export class ConsoleMailer implements Mailer {
  constructor(private logger: Logger) {}
  async send(m: Message) { this.logger.info("email (console mailer)", { to: m.to, subject: m.subject, body: m.text }); }
}
