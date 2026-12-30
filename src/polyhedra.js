import * as THREE from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';

import * as mat from './mat.js';
import { rec_lat } from './utils.js';

// More neighbors than this means that the bond cutoff is too long to describe a
// coordination shell. It also keeps a mistyped cutoff from adding thousands of atoms.
export const MAX_POLYHEDRON_CORNERS = 24;

// Shapes thinner than this fraction of their size are considered flat
const FLATNESS_TOLERANCE = 0.05;

// Faces whose normals differ by less than about 3 degrees belong to the same flat face
const COPLANAR_COSINE = Math.cos(3 * Math.PI / 180);

export function findCellNeighbors(lat, positions, atomNumbers, bondRules, getBondRuleKey) {
    /*
    Find the atoms bonded to each atom of the unit cell, including those in other cells.

    Uses the same criterion as buildBondList: there must be a bond rule for the pair
    and the distance must be shorter than its cutoff.

    Returns for each atom a list of { index, cell }, where index is the position of the
    neighbor in the unit cell and cell the lattice translation applied to it. The search
    around an atom stops once it has more than MAX_POLYHEDRON_CORNERS neighbors.
    */
    const reciprocal = rec_lat(lat);
    const reciprocalNorms = reciprocal.map(mat.vec_norm);

    return positions.map((center, i) => {
        const neighbors = [];

        for (let j = 0; j < positions.length; j++) {
            const rule = bondRules[getBondRuleKey(atomNumbers[i], atomNumbers[j])];
            if (!rule) {
                continue;
            }

            const delta = [0, 1, 2].map((axis) => positions[j][axis] - center[axis]);

            // range of translations that can bring the atom closer than the cutoff
            const first = [];
            const last = [];
            for (let axis = 0; axis < 3; axis++) {
                const reduced = mat.vec_dot(delta, reciprocal[axis]);
                const reach = rule.cutoff * reciprocalNorms[axis];
                first.push(Math.ceil(-reduced - reach));
                last.push(Math.floor(-reduced + reach));
            }

            for (let ix = first[0]; ix <= last[0]; ix++) {
                for (let iy = first[1]; iy <= last[1]; iy++) {
                    for (let iz = first[2]; iz <= last[2]; iz++) {
                        if (i === j && ix === 0 && iy === 0 && iz === 0) {
                            continue;
                        }
                        const x = delta[0] + ix * lat[0][0] + iy * lat[1][0] + iz * lat[2][0];
                        const y = delta[1] + ix * lat[0][1] + iy * lat[1][1] + iz * lat[2][1];
                        const z = delta[2] + ix * lat[0][2] + iy * lat[1][2] + iz * lat[2][2];
                        if (Math.sqrt(x * x + y * y + z * z) < rule.cutoff) {
                            neighbors.push({ index: j, cell: [ix, iy, iz] });
                            if (neighbors.length > MAX_POLYHEDRON_CORNERS) {
                                return neighbors;
                            }
                        }
                    }
                }
            }
        }

        return neighbors;
    });
}

export function getCellAtomPosition(lat, position, cell) {
    /*
    Position of an atom of the unit cell after translating it to another cell
    */
    return [0, 1, 2].map((axis) => (
        position[axis] + cell[0] * lat[0][axis] + cell[1] * lat[1][axis] + cell[2] * lat[2][axis]
    ));
}

export function describePolyhedronSites(lat, positions, cellNeighbors) {
    /*
    Check which atoms of the unit cell can be the center of a polyhedron.

    Returns for each atom { corners, problem }, where corners is the number of neighbors
    and problem is null or a short text with the reason why there is no polyhedron.
    */
    return cellNeighbors.map((neighbors) => {
        const corners = neighbors.length;
        let problem = null;

        if (corners === 0) {
            problem = 'no bonds';
        } else if (corners < 4) {
            problem = `only ${corners} neighbor${corners === 1 ? '' : 's'}`;
        } else if (corners > MAX_POLYHEDRON_CORNERS) {
            problem = 'too many neighbors';
        } else {
            const points = neighbors.map(({ index, cell }) => (
                new THREE.Vector3(...getCellAtomPosition(lat, positions[index], cell))
            ));
            if (isFlat(points)) {
                problem = 'flat';
            }
        }

        return { corners, problem };
    });
}

export function findMissingCornerAtoms(cellNeighbors, centerSites, repetitions) {
    /*
    Find the corners of the polyhedra that are outside of the displayed repetitions.

    centerSites is the set of atoms of the unit cell that have a polyhedron.
    Returns a list of { index, cell } without duplicates.
    */
    const [nx, ny, nz] = repetitions;
    const missing = new Map();

    for (let ix = 0; ix < nx; ix++) {
        for (let iy = 0; iy < ny; iy++) {
            for (let iz = 0; iz < nz; iz++) {
                centerSites.forEach((site) => {
                    const neighbors = cellNeighbors[site];
                    for (let i = 0; i < neighbors.length; i++) {
                        const { index, cell } = neighbors[i];
                        const x = ix + cell[0];
                        const y = iy + cell[1];
                        const z = iz + cell[2];
                        if (x >= 0 && x < nx && y >= 0 && y < ny && z >= 0 && z < nz) {
                            continue;
                        }
                        const key = `${index},${x},${y},${z}`;
                        if (!missing.has(key)) {
                            missing.set(key, { index, cell: [x, y, z] });
                        }
                    }
                });
            }
        }
    }

    return Array.from(missing.values());
}

function isFlat(points) {
    /*
    Check if the points are all close to a common line or plane
    */
    const origin = points[0];
    const offset = new THREE.Vector3();
    const axis = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const candidate = new THREE.Vector3();

    let size = 0;
    for (let i = 1; i < points.length; i++) {
        offset.subVectors(points[i], origin);
        if (offset.length() > size) {
            size = offset.length();
            axis.copy(offset);
        }
    }
    if (!(size > 0)) {
        return true;
    }
    axis.divideScalar(size);

    let width = 0;
    for (let i = 1; i < points.length; i++) {
        candidate.crossVectors(axis, offset.subVectors(points[i], origin));
        if (candidate.length() > width) {
            width = candidate.length();
            normal.copy(candidate);
        }
    }
    if (width < FLATNESS_TOLERANCE * size) {
        return true;
    }
    normal.divideScalar(width);

    let height = 0;
    for (let i = 1; i < points.length; i++) {
        height = Math.max(height, Math.abs(normal.dot(offset.subVectors(points[i], origin))));
    }
    return height < FLATNESS_TOLERANCE * size;
}

export function buildPolyhedron(points, labels) {
    /*
    Build the polyhedron that has the given points as corners.

    Returns { faces, edges } as flat lists with the labels of the corners, three for each
    triangle and two for each edge. The lines splitting a flat face into triangles are not
    included in the edges. Returns null when the points do not enclose a volume.
    */
    // ConvexHull can fail when the points are on a line, so this has to be checked before
    if (points.length < 4 || isFlat(points)) {
        return null;
    }

    const labelByPoint = new Map();
    for (let i = 0; i < points.length; i++) {
        labelByPoint.set(points[i], labels[i]);
    }

    const faces = [];
    const edges = [];
    const hull = new ConvexHull().setFromPoints(points);

    for (let i = 0; i < hull.faces.length; i++) {
        const face = hull.faces[i];
        let edge = face.edge;
        do {
            const from = labelByPoint.get(edge.tail().point);
            const to = labelByPoint.get(edge.head().point);
            faces.push(to);

            // each edge is shared by two faces: keep it only once
            if (from < to && face.normal.dot(edge.twin.face.normal) < COPLANAR_COSINE) {
                edges.push(from, to);
            }
            edge = edge.next;
        } while (edge !== face.edge);
    }

    return { faces, edges };
}
