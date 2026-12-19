import test from "node:test";
import assert from "node:assert/strict";

import { markerPattern, stripCommandEcho } from "../src/studio/serialOutput.ts";

test("markerPattern encontra o marcador mesmo quebrado pelo terminal", () => {
  const pattern = markerPattern("__NXabc");
  assert.match("__NXabc_0", pattern);
  assert.match("__NXab\r\nc_7", pattern);
  assert.match("__N\r\nXabc_12", pattern);
  assert.doesNotMatch("__NXabd_1", pattern);
  assert.equal("saída __NXabc_3 fim".match(pattern)?.[1], "3");
});

test("stripCommandEcho remove o eco do comando", () => {
  const sent = "git clone https://github.com/x/y; echo __NXabc_$?";
  assert.equal(stripCommandEcho(`${sent}\r\nclonando...\r\n`, sent), "clonando...\r\n");
});

test("stripCommandEcho lida com o eco quebrado em várias linhas", () => {
  const sent = "git clone https://github.com/x/y; echo __NXabc_$?";
  const wrapped = "git clone https://github.com/x/y; ec\r\nho __NXabc_$?\r\nsaida";
  assert.equal(stripCommandEcho(wrapped, sent), "saida");
});

test("stripCommandEcho não mexe em texto que não é o eco", () => {
  const sent = "ls /workspace; echo __NXabc_$?";
  assert.equal(stripCommandEcho("README.md\r\nsrc\r\n", sent), "README.md\r\nsrc\r\n");
});
