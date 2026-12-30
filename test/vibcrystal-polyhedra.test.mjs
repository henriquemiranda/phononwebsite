import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import * as THREE from 'three';

import {
  loadPhononClasses,
  setupLegacyTestEnv,
  teardownLegacyTestEnv,
} from './helpers/legacy-test-env.mjs';

const MOS2 = 'data/localdb/mos2_singlelayer/data.json';
const TISE2 = 'data/contribdb/tise2_bulk/data.json';
const HBN = 'data/contribdb/hbn_bulk/data.json';
const SILICON = 'test/fixtures/pymatgen/mp-149_pmg_bs.json';

// The displacements repeat every 8 cells for this k-point, which is used to compare
// atoms on both sides of the displayed cells with the ones of a larger block.
const KPOINT = [1 / 8, 1 / 4, 3 / 8];
const PERIOD = 8;

describe('VibCrystal polyhedra', () => {
  let dom;
  let $;
  let PhononWebpage;
  let VibCrystal;

  beforeEach(async () => {
    ({ dom, $ } = setupLegacyTestEnv());
    ({ PhononWebpage, VibCrystal } = await loadPhononClasses());
  });

  afterEach(() => {
    teardownLegacyTestEnv(dom);
  });

  function load(json, repetitions = null) {
    const viewer = new VibCrystal($('#vibcrystal'));
    // the scene can be built without a WebGL renderer
    viewer.scene = new THREE.Scene();
    viewer.camera = new THREE.PerspectiveCamera();
    viewer.initialized = true;

    const page = new PhononWebpage(viewer, { setClickEvent() {}, update() {} });
    page.loadURL({ json, name: 'test' });
    if (repetitions) {
      page.setRepetitions(repetitions);
      page.update();
    }
    return { page, viewer };
  }

  function selectModeAtGeneralKpoint(page, n = 1) {
    const k = 1;
    page.phonon.kpoints[k] = KPOINT;
    page.selectModeByBandIndex(k, n);
  }

  const countObjects = (viewer, prefix) => (
    viewer.scene.children.filter((child) => child.name.startsWith(prefix)).length
  );

  function getPolyhedra(viewer, atomNumber) {
    // corners of each polyhedron: group the triangles that are connected to each other
    const entry = viewer.polyhedrameshes.find((item) => item.atomNumber === atomNumber);
    const index = Array.from(entry.mesh.geometry.index.array);
    const groups = [];
    for (let i = 0; i < index.length; i += 3) {
      const triangle = index.slice(i, i + 3);
      // the triangles of a polyhedron are consecutive and form a closed surface
      const last = groups[groups.length - 1];
      if (!last || last.open === 0) {
        groups.push({ corners: new Set(), sides: new Set(), open: 0 });
      }
      const group = groups[groups.length - 1];
      for (let k = 0; k < 3; k++) {
        const [a, b] = [triangle[k], triangle[(k + 1) % 3]];
        group.corners.add(a);
        if (group.sides.delete(`${b}>${a}`)) {
          group.open -= 1;
        } else {
          group.sides.add(`${a}>${b}`);
          group.open += 1;
        }
      }
    }
    assert.equal(groups[groups.length - 1].open, 0);
    return groups.map((group) => group.corners);
  }

  function getDrawnAtomPosition(viewer, i) {
    const { mesh, instanceId } = viewer.atomInstanceRefs[i];
    return Array.from(mesh.instanceMatrix.array.slice(16 * instanceId + 12, 16 * instanceId + 15));
  }

  function assertPolyhedraMatchScene(viewer) {
    // every vertex is exactly at the position where its atom is drawn
    const vertices = viewer.polyhedraPositions.array;
    assert.equal(vertices.length, 3 * viewer.atomobjects.length);
    for (let i = 0; i < viewer.atomobjects.length; i++) {
      assert.deepEqual(Array.from(vertices.slice(3 * i, 3 * i + 3)), getDrawnAtomPosition(viewer, i));
    }

    // every bond goes from one atom to the other
    const matrix = new THREE.Matrix4();
    const end = new THREE.Vector3();
    viewer.bonds.forEach((bond, i) => {
      viewer.bondmesh.getMatrixAt(2 * i, matrix);
      end.set(0, -0.5, 0).applyMatrix4(matrix);
      assert.ok(end.distanceTo(new THREE.Vector3().fromArray(vertices, 3 * bond.a_index)) < 1e-4);
      viewer.bondmesh.getMatrixAt(2 * i + 1, matrix);
      end.set(0, 0.5, 0).applyMatrix4(matrix);
      assert.ok(end.distanceTo(new THREE.Vector3().fromArray(vertices, 3 * bond.b_index)) < 1e-4);
    });
  }

  it('shows no polyhedra by default', () => {
    const { page, viewer } = load(MOS2);
    assert.equal(countObjects(viewer, 'polyhedra'), 0);
    assert.equal(viewer.extraAtoms.length, 0);
    assert.equal(viewer.atomobjects.length, page.atoms.length);
  });

  for (const [name, json, center, distance] of [['MoS2', MOS2, 42, 2.41], ['TiSe2', TISE2, 22, 2.55]]) {
    for (const repetitions of [[5, 5, 1], [1, 1, 1], [2, 3, 2]]) {
      it(`completes all the ${name} polyhedra in ${repetitions.join('x')} cells`, () => {
        const { page, viewer } = load(json, repetitions);
        viewer.setPolyhedraVisible(center, true);

        const ncells = repetitions[0] * repetitions[1] * repetitions[2];
        const polyhedra = getPolyhedra(viewer, center);
        assert.equal(polyhedra.length, ncells);

        const bonded = new Set(viewer.bonds.map((bond) => `${bond.a_index}-${bond.b_index}`));
        const centers = [];
        for (let i = 0; i < page.atoms.length; i++) {
          if (viewer.atomobjects[i].atom_number === center) { centers.push(i); }
        }
        polyhedra.forEach((corners, i) => {
          assert.equal(corners.size, 6);
          corners.forEach((corner) => {
            const pair = [centers[i], corner].sort((a, b) => a - b);
            assert.ok(bonded.has(pair.join('-')), 'every corner has a bond to the center');
            const length = viewer.atompos[centers[i]].distanceTo(viewer.atompos[corner]);
            assert.ok(Math.abs(length - distance) < 0.01);
          });
        });
        assert.equal(viewer.bonds.length, 6 * ncells);
      });
    }
  }

  it('keeps the polyhedra exactly on the atoms and bonds during the animation', () => {
    for (const [json, center] of [[MOS2, 42], [TISE2, 22], [SILICON, 14]]) {
      const { page, viewer } = load(json);
      viewer.setPolyhedraVisible(center, true);
      selectModeAtGeneralKpoint(page);

      const initial = Array.from(viewer.polyhedraPositions.array);
      for (const amplitude of [0.2, 3]) {
        for (let step = 0; step < 8; step++) {
          const phase = 2 * Math.PI * (step + 0.3) / 8;
          viewer.updateDynamicTransforms(amplitude * Math.cos(phase), amplitude * Math.sin(phase));
          assertPolyhedraMatchScene(viewer);
        }
      }
      assert.notDeepEqual(Array.from(viewer.polyhedraPositions.array), initial, 'the atoms move');
    }
  });

  it('moves the extra atoms as in a larger block', () => {
    for (const [json, center] of [[MOS2, 42], [TISE2, 22], [SILICON, 14]]) {
      const { page, viewer } = load(json);
      viewer.setPolyhedraVisible(center, true);
      selectModeAtGeneralKpoint(page);
      assert.ok(viewer.extraAtoms.length > 0);
      assert.ok(viewer.extraAtoms.some(({ cell }) => cell.some((c) => c < 0)));

      const natoms = page.phonon.natoms;
      const block = page.getVibrations(PERIOD, PERIOD, PERIOD);
      viewer.extraAtoms.forEach(({ index, cell }, i) => {
        const [x, y, z] = cell.map((c) => (c + PERIOD) % PERIOD);
        const expected = block[((x * PERIOD + y) * PERIOD + z) * natoms + index];
        const components = viewer.vibrationComponents[page.atoms.length + i];
        for (let axis = 0; axis < 3; axis++) {
          assert.ok(Math.abs(components[axis][0] - expected[axis].real()) < 1e-8);
          assert.ok(Math.abs(components[axis][1] - expected[axis].imag()) < 1e-8);
        }
      });
    }
  });

  it('keeps the meshes when another mode is selected', () => {
    const { page, viewer } = load(TISE2);
    viewer.setPolyhedraVisible(22, true);
    const mesh = viewer.polyhedrameshes[0].mesh;
    const before = JSON.stringify(viewer.vibrationComponents);

    selectModeAtGeneralKpoint(page, 4);

    assert.equal(viewer.polyhedrameshes[0].mesh, mesh);
    assert.ok(viewer.scene.children.includes(mesh));
    assert.notEqual(JSON.stringify(viewer.vibrationComponents), before);
    assert.equal(viewer.vibrationComponents.length, viewer.atomobjects.length);
    assertPolyhedraMatchScene(viewer);
  });

  it('adds and removes the polyhedra without moving the structure', () => {
    const { page, viewer } = load(MOS2);
    const natoms = page.atoms.length;
    const center = viewer.geometricCenter.clone();
    const positions = viewer.atompos.map((position) => position.toArray());
    const nbonds = viewer.bonds.length;

    viewer.setPolyhedraVisible(42, true);
    assert.equal(countObjects(viewer, 'polyhedra-42'), 1);
    assert.equal(countObjects(viewer, 'polyhedra-edges'), 1);
    assert.ok(viewer.atomobjects.length > natoms);
    assert.deepEqual(viewer.geometricCenter, center);
    assert.deepEqual(viewer.atompos.slice(0, natoms).map((position) => position.toArray()), positions);
    assert.equal(page.atoms.length, natoms, 'the atoms used by the rest of the page do not change');

    viewer.setPolyhedraVisible(42, false);
    assert.equal(countObjects(viewer, 'polyhedra'), 0);
    assert.equal(viewer.atomobjects.length, natoms);
    assert.equal(viewer.bonds.length, nbonds);
    assert.equal(viewer.polyhedraPositions, null);
  });

  it('draws tetrahedra when the center and the corners are the same species', () => {
    const { page, viewer } = load(SILICON, [2, 2, 2]);
    viewer.setPolyhedraVisible(14, true);
    const polyhedra = getPolyhedra(viewer, 14);
    assert.equal(polyhedra.length, page.atoms.length, 'the extra atoms have no polyhedra');
    polyhedra.forEach((corners) => assert.equal(corners.size, 4));
  });

  it('does not add atoms for species without polyhedra', () => {
    const { page, viewer } = load(MOS2);
    viewer.setPolyhedraVisible(16, true);
    assert.equal(countObjects(viewer, 'polyhedra'), 0);
    assert.equal(viewer.atomobjects.length, page.atoms.length);
  });

  it('follows the bond rules', () => {
    const { viewer } = load(MOS2);
    viewer.setPolyhedraVisible(42, true);
    viewer.removeBondRule(42, 16);
    viewer.updatelocal();
    assert.equal(countObjects(viewer, 'polyhedra'), 0);
    assert.equal(viewer.extraAtoms.length, 0);

    viewer.setBondRule(42, 16, 2.5);
    viewer.updatelocal();
    assert.equal(getPolyhedra(viewer, 42).length, 25);
  });

  it('uses the repetitions typed in the page', () => {
    const { page, viewer } = load(TISE2);
    viewer.setPolyhedraVisible(22, true);
    page.dom_nx = { val: () => '3' };
    page.dom_ny = { val: () => '2' };
    page.dom_nz = { val: () => '2' };
    page.update();
    assert.equal(getPolyhedra(viewer, 22).length, 12);
    assertPolyhedraMatchScene(viewer);
  });

  it('draws arrows on the extra atoms too', () => {
    const { viewer } = load(MOS2);
    viewer.arrows = true;
    viewer.setPolyhedraVisible(42, true);
    assert.equal(viewer.arrowmesh.count, viewer.atomobjects.length);
  });

  it('works without shading', () => {
    const { viewer } = load(MOS2);
    viewer.shading = false;
    const warnings = [];
    const warn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      viewer.setPolyhedraVisible(42, true);
    } finally {
      console.warn = warn;
    }
    assert.deepEqual(warnings, []);
    assert.equal(getPolyhedra(viewer, 42).length, 25);
  });

  describe('controls', () => {
    function loadWithControls(json) {
      $('body').append(
        '<div id="centers"></div><input id="opacity" type="range"><button id="reset"></button>'
      );
      const { page, viewer } = load(json);
      viewer.setPolyhedraControls($('#centers'), $('#opacity'), $('#reset'));
      return { page, viewer };
    }
    const toggle = (atomNumber) => $(`#centers input[data-polyhedra-toggle="${atomNumber}"]`);
    const color = (atomNumber) => $(`#centers input[data-polyhedra-color="${atomNumber}"]`);

    it('lists the species and explains which ones have no polyhedra', () => {
      loadWithControls(MOS2);
      assert.equal($('#centers .polyhedra-center').length, 2);
      assert.equal(toggle(42).prop('disabled'), false);
      assert.equal(toggle(42).prop('checked'), false);
      assert.match(toggle(42).closest('.polyhedra-center').text(), /6 corners/);
      assert.equal(toggle(16).prop('disabled'), true);
      assert.match(toggle(16).closest('.polyhedra-center').text(), /only 3 neighbors/);
    });

    it('lists the species of the new material after loading it', () => {
      const { page } = loadWithControls(MOS2);
      page.loadURL({ json: HBN, name: 'hBN' });
      assert.equal(toggle(42).length, 0);
      assert.equal(toggle(5).prop('disabled'), true);
      assert.equal(toggle(7).prop('disabled'), true);
    });

    it('toggles the polyhedra of a species', () => {
      const { viewer } = loadWithControls(MOS2);
      toggle(42).prop('checked', true).trigger('change');
      assert.equal(countObjects(viewer, 'polyhedra-42'), 1);
      assert.equal(toggle(42).prop('checked'), true);
      toggle(42).prop('checked', false).trigger('change');
      assert.equal(countObjects(viewer, 'polyhedra'), 0);
      assert.equal(toggle(42).prop('checked'), false);
    });

    it('follows the atom color until another one is chosen', () => {
      const { viewer } = loadWithControls(MOS2);
      viewer.setPolyhedraVisible(42, true);
      const { material } = viewer.polyhedrameshes[0].mesh;
      assert.equal(material.color.getHex(), viewer.getAtomColorHex(42));

      viewer.setAtomColorOverride(42, '#123456');
      viewer.refreshColorsInPlace();
      assert.equal(material.color.getHex(), 0x123456);
      assert.equal(color(42).val(), '#123456');

      color(42).val('#ff8800').trigger('change');
      assert.equal(material.color.getHex(), 0xff8800);
      assert.equal(viewer.getAtomColorHex(42), 0x123456, 'the atoms keep their color');

      viewer.updatelocal();
      assert.equal(viewer.polyhedrameshes[0].mesh.material.color.getHex(), 0xff8800);
      assert.equal(color(42).val(), '#ff8800');
    });

    it('changes the opacity without rebuilding the scene', () => {
      const { viewer } = loadWithControls(MOS2);
      viewer.setPolyhedraVisible(42, true);
      const { mesh } = viewer.polyhedrameshes[0];
      viewer.needsRender = false;

      $('#opacity').val('0.7').trigger('input');
      assert.equal(viewer.polyhedrameshes[0].mesh, mesh);
      assert.equal(mesh.material.opacity, 0.7);
      assert.equal(mesh.material.depthWrite, false);
      assert.equal(viewer.needsRender, true);

      $('#opacity').val('1').trigger('input');
      assert.equal(mesh.material.depthWrite, true);
    });

    it('resets to the default state', () => {
      const { viewer } = loadWithControls(MOS2);
      viewer.setPolyhedraVisible(42, true);
      color(42).val('#ff8800').trigger('change');
      $('#opacity').val('0.7').trigger('input');

      $('#reset').trigger('click');
      assert.equal(countObjects(viewer, 'polyhedra'), 0);
      assert.equal(toggle(42).prop('checked'), false);
      assert.equal(viewer.polyhedraOpacity, viewer.defaultPolyhedraOpacity);
      assert.equal(Number($('#opacity').val()), viewer.defaultPolyhedraOpacity);
      assert.equal(viewer.getPolyhedraColorHex(42), viewer.getAtomColorHex(42));
    });
  });
});
