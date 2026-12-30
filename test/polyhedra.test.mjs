import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';

import {
  MAX_POLYHEDRON_CORNERS,
  buildPolyhedron,
  describePolyhedronSites,
  findCellNeighbors,
  findMissingCornerAtoms,
} from '../src/polyhedra.js';

const signs = [-1, 1];
const shapes = {
  tetrahedron: {
    points: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
    triangles: 4,
    edges: 6,
  },
  octahedron: {
    points: [[2, 0, 0], [-2, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 2], [0, 0, -2]],
    triangles: 8,
    edges: 12,
  },
  'trigonal prism': {
    points: [0, 1, 2].flatMap((k) => signs.map((s) => [
      1.8 * Math.cos(2 * Math.PI * k / 3), 1.8 * Math.sin(2 * Math.PI * k / 3), 1.5 * s,
    ])),
    triangles: 8,
    edges: 9,
  },
  'square pyramid': {
    points: [[2, 0, 0], [-2, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 2]],
    triangles: 6,
    edges: 8,
  },
  cube: {
    points: signs.flatMap((x) => signs.flatMap((y) => signs.map((z) => [1.4 * x, 1.4 * y, 1.4 * z]))),
    triangles: 12,
    edges: 12,
  },
  cuboctahedron: {
    points: signs.flatMap((a) => signs.flatMap((b) => [[a, b, 0], [a, 0, b], [0, a, b]])),
    triangles: 20,
    edges: 24,
  },
};

const toVectors = (points) => points.map((point) => new THREE.Vector3(...point));
const makeLabels = (points) => points.map((_, i) => 10 + i);
const bondKey = (a, b) => `${Math.min(a, b)}-${Math.max(a, b)}`;

describe('buildPolyhedron', () => {
  for (const [name, shape] of Object.entries(shapes)) {
    it(`builds a closed ${name} without lines across its flat faces`, () => {
      // rotate it, so that its faces are not aligned with the axes
      const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 1.1, -0.7));
      const points = toVectors(shape.points).map((point) => point.applyQuaternion(rotation));
      const labels = makeLabels(points);
      const { faces, edges } = buildPolyhedron(points, labels);

      assert.equal(faces.length, 3 * shape.triangles);
      assert.equal(edges.length, 2 * shape.edges);
      assert.deepEqual([...new Set(faces)].sort((a, b) => a - b), labels);

      // closed surface: each side of a triangle is used once in each direction
      const sides = new Set();
      for (let i = 0; i < faces.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          sides.add(`${faces[i + k]}>${faces[i + (k + 1) % 3]}`);
        }
      }
      assert.equal(sides.size, faces.length);
      sides.forEach((side) => assert.ok(sides.has(side.split('>').reverse().join('>'))));

      // the triangles face outwards
      const centroid = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);
      for (let i = 0; i < faces.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => points[faces[i + k] - 10]);
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        assert.ok(normal.dot(a.clone().sub(centroid)) > 0);
      }
    });
  }

  it('returns null when the corners do not enclose a volume', () => {
    const degenerate = {
      triangle: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      square: [[2, 0, 0], [-2, 0, 0], [0, 2, 0], [0, -2, 0]],
      'nearly flat square': [[2, 0, 0.01], [-2, 0, 0.01], [0, 2, -0.01], [0, -2, -0.01]],
      line: [[1, 0, 0], [2, 0, 0], [-1, 0, 0], [-2, 0, 0]],
      'same point': [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]],
      nothing: [],
    };
    for (const [name, points] of Object.entries(degenerate)) {
      assert.equal(buildPolyhedron(toVectors(points), makeLabels(points)), null, name);
    }
  });
});

describe('periodic neighbors', () => {
  // cubic perovskite: Sr at the corner, Ti at the center and O at the face centers
  const a = 3.9;
  const lat = [[a, 0, 0], [0, a, 0], [0, 0, a]];
  const numbers = [38, 22, 8, 8, 8];
  const reduced = [[0, 0, 0], [0.5, 0.5, 0.5], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5]];
  const positions = reduced.map((p) => p.map((x) => x * a));
  const rules = {
    '8-22': { a: 8, b: 22, cutoff: 2.0 },
    '8-38': { a: 8, b: 38, cutoff: 2.8 },
  };

  it('finds the full coordination of each site', () => {
    const neighbors = findCellNeighbors(lat, positions, numbers, rules, bondKey);
    assert.deepEqual(neighbors.map((n) => n.length), [12, 6, 6, 6, 6]);

    const sites = describePolyhedronSites(lat, positions, neighbors);
    assert.deepEqual(sites[0], { corners: 12, problem: null });
    assert.deepEqual(sites[1], { corners: 6, problem: null });
  });

  it('does not depend on which copy of an atom is in the unit cell', () => {
    const moved = positions.map((p, i) => p.map((x, axis) => x + a * ((i * 3 + axis) % 5 - 2)));
    const neighbors = findCellNeighbors(lat, moved, numbers, rules, bondKey);
    assert.deepEqual(neighbors.map((n) => n.length), [12, 6, 6, 6, 6]);
  });

  it('explains why a site has no polyhedron', () => {
    const problems = (testRules) => describePolyhedronSites(
      lat, positions, findCellNeighbors(lat, positions, numbers, testRules, bondKey)
    ).map((site) => site.problem);

    assert.deepEqual(problems({ '8-22': rules['8-22'] }), [
      'no bonds', null, 'only 2 neighbors', 'only 2 neighbors', 'only 2 neighbors',
    ]);
    // O has 4 Sr neighbors in a plane
    assert.equal(problems({ '8-38': rules['8-38'] })[2], 'flat');
    assert.equal(problems({ '8-22': { a: 8, b: 22, cutoff: 500 } })[1], 'too many neighbors');
  });

  it('stops looking for neighbors when the cutoff is unreasonably long', () => {
    const neighbors = findCellNeighbors(
      lat, positions, numbers, { '8-22': { a: 8, b: 22, cutoff: 5000 } }, bondKey
    );
    assert.equal(neighbors[1].length, MAX_POLYHEDRON_CORNERS + 1);
  });

  it('lists the corners outside of the displayed cells only once', () => {
    const neighbors = findCellNeighbors(lat, positions, numbers, rules, bondKey);

    // one octahedron: 3 of the 6 O are in the cell
    assert.equal(findMissingCornerAtoms(neighbors, new Set([1]), [1, 1, 1]).length, 3);

    // 2x2x2 octahedra: one layer of 4 O is missing in each direction
    const missing = findMissingCornerAtoms(neighbors, new Set([1]), [2, 2, 2]);
    assert.equal(missing.length, 12);
    assert.equal(new Set(missing.map((atom) => JSON.stringify(atom))).size, 12);
    missing.forEach(({ index, cell }) => {
      assert.equal(numbers[index], 8);
      assert.ok(cell.some((c) => c < 0 || c >= 2));
    });

    assert.deepEqual(findMissingCornerAtoms(neighbors, new Set(), [2, 2, 2]), []);
  });
});
