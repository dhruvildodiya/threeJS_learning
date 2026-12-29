import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { blurField } from "../../apps/client/src/engine/contactShadows.ts";
import { markWideNeon } from "../../apps/client/src/engine/ArenaSurfaceStyler.ts";

const require = createRequire(
  path.resolve(import.meta.dirname, "../../apps/client/package.json")
);
const THREE = await import(require.resolve("three"));

// Contact shadow blur: keeps totals, spreads evenly, leaves flat areas alone
{
  const size = 64;
  const field = new Float32Array(size * size);
  field[32 * size + 32] = 1000;
  const blurred = blurField(field, size, 3);
  const total = blurred.reduce((sum, v) => sum + v, 0);
  assert.ok(Math.abs(total - 1000) < 0.5, `Blur changed the total: ${total}`);
  const at = (x: number, y: number) => blurred[y * size + x];
  assert.ok(Math.abs(at(28, 32) - at(36, 32)) < 1e-3, "Symmetric in x");
  assert.ok(Math.abs(at(32, 28) - at(28, 32)) < 1e-3, "Same in x and y");
  assert.ok(at(32, 32) > at(36, 32) && at(36, 32) > at(39, 32));
  const flat = blurField(new Float32Array(size * size).fill(255), size, 3);
  assert.ok(flat.every((v) => Math.abs(v - 255) < 0.01), "Edges stay solid");
  console.log("1. Contact shadow blur PASSED");
}

// Thin strips glow at full strength, wide panels are dimmed
{
  const strip = markWideNeon(new THREE.PlaneGeometry(5, 0.1) as never);
  const panel = markWideNeon(new THREE.PlaneGeometry(3, 2) as never);
  const values = (g: typeof strip) => [...g.getAttribute("neonWidth").array];
  assert.ok(values(strip).every((v) => v === 0));
  assert.ok(values(panel).every((v) => v === 1));
  assert.equal(values(panel).length, panel.getAttribute("position").count);
  console.log("2. Neon strip detection PASSED");
}
console.log("ALL M7.4 ATMOSPHERE TESTS PASSED");
