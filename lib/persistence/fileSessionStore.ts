import session from 'express-session';
import fs from 'fs';
import path from 'path';

export class FileSessionStore extends session.Store {
  constructor(private readonly sessionsDir: string) {
    super();
    fs.mkdirSync(this.sessionsDir, { recursive: true });
  }

  private sessionPath(sid: string) {
    return path.join(this.sessionsDir, `${encodeURIComponent(sid)}.json`);
  }

  get(sid: string, callback: (err: any, session?: any | null) => void) {
    fs.readFile(this.sessionPath(sid), 'utf-8', (error, raw) => {
      if (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          callback(null, null);
          return;
        }
        callback(error);
        return;
      }

      try {
        const value = JSON.parse(raw);
        const expires = value?.cookie?.expires ? new Date(value.cookie.expires).getTime() : null;
        if (expires && expires <= Date.now()) {
          this.destroy(sid, () => callback(null, null));
          return;
        }
        callback(null, value);
      } catch (parseError) {
        callback(parseError);
      }
    });
  }

  set(sid: string, sess: any, callback?: (err?: any) => void) {
    try {
      fs.mkdirSync(this.sessionsDir, { recursive: true });
      const target = this.sessionPath(sid);
      const temp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      fs.writeFile(temp, JSON.stringify(sess), (writeError) => {
        if (writeError) {
          callback?.(writeError);
          return;
        }
        fs.rename(temp, target, (renameError) => callback?.(renameError || undefined));
      });
    } catch (error) {
      callback?.(error);
    }
  }

  destroy(sid: string, callback?: (err?: any) => void) {
    fs.rm(this.sessionPath(sid), { force: true }, (error) => callback?.(error || undefined));
  }

  touch(sid: string, sess: any, callback?: (err?: any) => void) {
    this.set(sid, sess, callback);
  }
}
