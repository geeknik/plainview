// Webpack-style bundles name their later-loaded files with a small expression, such as
//   r.u = e => "js/" + ({ 5: "admin" }[e] || e) + "." + { 5: "dfda4142" }[e] + ".js"
// This reads that expression without running any page code. It understands only strings,
// numbers, lookup tables, joins, and conditions, and rejects everything else.
function parseChunkNamer(text, start, parameter) {
  let position = start;

  function skipSpace() {
    const space = /(?:\s|\/\*[^]*?\*\/|\/\/[^\n]*)*/y;
    space.lastIndex = position;
    position += space.exec(text)[0].length;
  }

  function take(token) {
    skipSpace();
    if (!text.startsWith(token, position)) return false;
    position += token.length;
    return true;
  }

  function expect(token) {
    if (!take(token)) throw new SyntaxError('Unsupported chunk name expression');
  }

  function match(pattern) {
    skipSpace();
    pattern.lastIndex = position;
    const found = pattern.exec(text);
    if (found) position += found[0].length;
    return found;
  }

  function conditional() {
    const condition = either();
    if (!take('?')) return condition;
    const yes = conditional();
    expect(':');
    const no = conditional();
    return id => condition(id) ? yes(id) : no(id);
  }

  function either() {
    let left = equality();
    while (take('||')) {
      const first = left;
      const second = equality();
      left = id => first(id) || second(id);
    }
    return left;
  }

  function equality() {
    const left = join();
    if (!take('===') && !take('==')) return left;
    const right = join();
    return id => String(left(id)) === String(right(id));
  }

  function join() {
    const parts = [lookup()];
    while (take('+')) parts.push(lookup());
    return parts.length === 1 ? parts[0] : id => joinAll(parts, id);
  }

  function joinAll(parts, id) {
    const values = parts.map(part => part(id));
    return values.includes(undefined) ? undefined : values.join('');
  }

  function lookup() {
    let value = primary();
    while (take('[')) {
      const table = value;
      const key = conditional();
      expect(']');
      value = id => {
        const entries = table(id);
        return entries instanceof Map ? entries.get(String(key(id))) : undefined;
      };
    }
    return value;
  }

  function primary() {
    if (take('(')) {
      const value = conditional();
      expect(')');
      return value;
    }
    if (take('{')) return table();
    if (take('`')) return template();
    const literal = match(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|(\d[\w.]*)|([A-Za-z_$][\w$]*)/y);
    if (!literal) throw new SyntaxError('Unsupported chunk name expression');
    if (literal[4]) {
      if (literal[4] !== parameter) throw new SyntaxError('Unknown name in chunk name expression');
      return id => id;
    }
    const value = literal[3] ? String(Number(literal[3])) : unescape(literal[1] ?? literal[2]);
    return () => value;
  }

  function template() {
    const parts = [];
    for (;;) {
      const chunk = /(?:[^`\\$]|\\.|\$(?!\{))*/y;
      chunk.lastIndex = position;
      const plain = unescape(chunk.exec(text)[0]);
      position = chunk.lastIndex;
      parts.push(() => plain);
      if (text[position] === '`') {
        position++;
        return id => joinAll(parts, id);
      }
      expect('${');
      parts.push(conditional());
      expect('}');
    }
  }

  function table() {
    const entries = new Map();
    while (!take('}')) {
      const key = match(/"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`\\$]*)`|(\d[\w.]*)|([A-Za-z_$][\w$]*)/y);
      if (!key) throw new SyntaxError('Unsupported chunk name table');
      expect(':');
      const value = match(/"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`\\$]*)`|(\d[\w.]*)|null/y);
      if (!value) throw new SyntaxError('Unsupported chunk name table');
      const name = key[4] ? String(Number(key[4])) : key[1] ?? key[2] ?? key[3] ?? key[5];
      const result = value[1] ?? value[2] ?? value[3] ?? value[4];
      if (result !== undefined) entries.set(name, result);
      if (!take(',')) {
        expect('}');
        break;
      }
    }
    chunkIds.push(...entries.keys());
    return () => entries;
  }

  function unescape(value) {
    return value.replace(/\\(.)/g, '$1');
  }

  const chunkIds = [];
  if (take('{')) expect('return');
  return { name: conditional(), chunkIds };
}

// Returns the paths of later-loaded files named by a webpack-style runtime, relative to its public path.
function findChunkNames(text, knownIds) {
  const names = new Set();
  let attempts = 0;
  for (const found of text.matchAll(/\.u\s{0,5}=\s{0,5}(?:function\s{0,5}\(\s{0,5}([\w$]{1,40})\s{0,5}\)|\(?\s{0,5}([\w$]{1,40})\s{0,5}\)?\s{0,5}=>)/g)) {
    // The page controls this text, so limit how much of it is worked through.
    if (++attempts > 20) break;
    try {
      const { name, chunkIds } = parseChunkNamer(text, found.index + found[0].length, found[1] ?? found[2]);
      for (const id of [...new Set([...chunkIds, ...knownIds])].slice(0, 1000)) {
        const path = name(id);
        if (typeof path === 'string' && /\.m?js$/.test(path) && path.length < 500) names.add(path);
      }
    } catch {
      // Not a chunk name expression, or a form this parser does not support.
    }
  }
  return names;
}
