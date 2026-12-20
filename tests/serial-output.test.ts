import test from "node:test";
import assert from "node:assert/strict";

import { markerPattern, stripAnsi, stripCommandEcho } from "../src/studio/serialOutput.ts";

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

test("stripAnsi remove cores e mantém o texto", () => {
  assert.equal(stripAnsi("\u001B[0;0mLICENSE\u001B[m  \u001B[1;34msrc\u001B[m"), "LICENSE  src");
  assert.equal(stripAnsi("sem cor"), "sem cor");
  assert.equal(stripAnsi("\u001B]0;título\u0007texto"), "texto");
});
