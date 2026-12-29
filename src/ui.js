const LOGO = [
  '██████╗  ██████╗  ██████╗ ██╗  ██╗',
  '██╔══██╗██╔═══██╗██╔═══██╗██║ ██╔╝',
  '██████╔╝██║   ██║██║   ██║█████╔╝ ',
  '██╔══██╗██║   ██║██║   ██║██╔═██╗ ',
  '██║  ██║╚██████╔╝╚██████╔╝██║  ██╗',
  '╚═╝  ╚═╝ ╚═════╝  ╚═════╝ ╚═╝  ╚═╝',
];

const ANSI = {
  bold: '1',
  dim: '2',
  coral: '38;2;255;122;89',
  mint: '38;2;127;224;196',
  red: '31',
  green: '32',
  yellow: '33',
};

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function createUi({
  stream = process.stdout,
  errStream = process.stderr,
  color = true,
  spinner = false,
} = {}) {
  const useColor = Boolean(color);

  function style(names, text) {
    const value = String(text);
    if (!useColor) return value;
    const codes = String(names)
      .split(/\s+/)
      .filter(Boolean)
      .map((name) => ANSI[name] || '')
      .filter(Boolean);
    if (!codes.length) return value;
    return `\x1b[${codes.join(';')}m${value}\x1b[0m`;
  }

  function line(text = '') {
    stream.write(`${text}\n`);
  }

  function field(label, value) {
    line(`  ${String(label).padEnd(10)} ${value}`);
  }

  return {
    color: useColor,
    style,
    line,
    field,
    raw(text) {
      stream.write(String(text));
    },
    heading(text) {
      line('');
      line(`  ${style('bold', text)}`);
    },
    banner({ mode, model, workspace }) {
      line('');
      for (const row of LOGO) line(`  ${style('coral bold', row)}`);
      line('');
      line(`  ${style('bold', 'Your command line, handled.')}`);
      line(`  ${style('dim', `${mode} · ${model} · ${workspace}`)}`);
      line(`  ${style('dim', 'Type /help for commands. /exit to quit.')}`);
      line('');
    },
    prompt() {
      return `${style('coral bold', '›')} `;
    },
    thought(text) {
      line(`  ${style('dim', `· ${text}`)}`);
    },
    toolStart(tool, summary) {
      line(`  ${style('mint', '▸')} ${style('bold', tool)}${summary ? `  ${summary}` : ''}`);
    },
    toolEnd(ok, note) {
      if (ok) line(`    ${style('green', '✓')} ${style('dim', note)}`);
      else line(`    ${style('red', '✗')} ${style('red', note)}`);
    },
    denied() {
      line(`    ${style('yellow', '⊘')} ${style('dim', 'Denied. Rook will not run it.')}`);
    },
    approval(toolName, preview) {
      stream.write('\n');
      line(`  ${style('yellow bold', `Approve ${toolName}?`)}`);
      for (const row of String(preview ?? '').split('\n')) line(`    ${row}`);
    },
    answer(text) {
      stream.write(`\n${text}\n\n`);
    },
    info(text) {
      line(`  ${text}`);
    },
    ok(text) {
      line(`  ${style('green', '✓')} ${text}`);
    },
    fail(text) {
      line(`  ${style('red', '✗')} ${text}`);
    },
    note(text) {
      line(`  ${style('dim', text)}`);
    },
    tip(text) {
      line(`  ${text}`);
    },
    warn(text) {
      errStream.write(`${style('yellow', '!')} ${text}\n`);
    },
    hint(text) {
      errStream.write(`  ${text}\n`);
    },
    error(text) {
      errStream.write(`${style('red bold', 'Rook:')} ${text}\n`);
    },
    spinner(label = 'Thinking') {
      if (!spinner) return { stop() {} };
      let frame = 0;
      let stopped = false;
      const started = Date.now();
      const render = () => {
        if (stopped) return;
        const seconds = Math.floor((Date.now() - started) / 1000);
        const suffix = seconds > 0 ? `… ${seconds}s` : '…';
        stream.write(`\r\x1b[2K  ${style('coral', SPINNER_FRAMES[frame % SPINNER_FRAMES.length])} ${style('dim', `${label}${suffix}`)}`);
        frame += 1;
      };
      render();
      const timer = setInterval(render, 90);
      if (typeof timer.unref === 'function') timer.unref();
      return {
        stop() {
          if (stopped) return;
          stopped = true;
          clearInterval(timer);
          stream.write('\r\x1b[2K');
        },
      };
    },
  };
}
