const poly3 = require('../../geometries/poly3')

// Decimation of a polygon soup by quadric-error edge collapse.
//
// The coplanar merge performed by mergePolygons() can only reduce a geometry
// whose faces are already coplanar. Smooth, tessellated surfaces (spheres,
// filleted solids, ...) have a distinct plane per facet, so they survive that
// step untouched. This pass reduces those surfaces by collapsing short edges
// while keeping the quadric error of the surface below a tolerance.
//
// Vertices lying on one of the six bounding box planes are pinned, which
// preserves the extents of the original geometry in every direction.

// the ten independent coefficients of a symmetric 4x4 quadric
const QUADRIC_TERMS = [
  [0, 0], [0, 1], [0, 2], [0, 3],
  [1, 1], [1, 2], [1, 3],
  [2, 2], [2, 3],
  [3, 3]
]

const addQuadric = (destination, source) => {
  for (let i = 0; i < QUADRIC_TERMS.length; i++) destination[i] += source[i]
}

// accumulate the plane quadric of a triangle, weighted by its area
const planeQuadric = (v0, v1, v2, out) => {
  const ux = v1[0] - v0[0]
  const uy = v1[1] - v0[1]
  const uz = v1[2] - v0[2]
  const vx = v2[0] - v0[0]
  const vy = v2[1] - v0[1]
  const vz = v2[2] - v0[2]
  let nx = uy * vz - uz * vy
  let ny = uz * vx - ux * vz
  let nz = ux * vy - uy * vx
  const length = Math.hypot(nx, ny, nz)
  if (!(length > 1e-15)) {
    out.fill(0)
    return
  }
  const area = length / 2
  nx /= length
  ny /= length
  nz /= length
  const d = -(nx * v0[0] + ny * v0[1] + nz * v0[2])
  const plane = [nx, ny, nz, d]
  for (let i = 0; i < QUADRIC_TERMS.length; i++) {
    const [row, column] = QUADRIC_TERMS[i]
    out[i] = plane[row] * plane[column] * area
  }
}

const evaluateQuadric = (quadric, point) => {
  const [x, y, z, w] = point
  return quadric[9] +
    quadric[0] * x * x + quadric[4] * y * y + quadric[7] * z * z +
    2 * (quadric[1] * x * y + quadric[2] * x * z + quadric[3] * x * w +
      quadric[5] * y * z + quadric[6] * y * w + quadric[8] * z * w)
}

const determinant3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
  m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
  m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])

// the position minimizing the quadric, or null when the system is singular
const optimalPosition = (quadric) => {
  const matrix = [
    [quadric[0], quadric[1], quadric[2]],
    [quadric[1], quadric[4], quadric[5]],
    [quadric[2], quadric[5], quadric[7]]
  ]
  const right = [-quadric[3], -quadric[6], -quadric[8]]
  const determinant = determinant3(matrix)
  if (Math.abs(determinant) < 1e-12) return null
  const x = determinant3([[right[0], matrix[0][1], matrix[0][2]], [right[1], matrix[1][1], matrix[1][2]], [right[2], matrix[2][1], matrix[2][2]]]) / determinant
  const y = determinant3([[matrix[0][0], right[0], matrix[0][2]], [matrix[1][0], right[1], matrix[1][2]], [matrix[2][0], right[2], matrix[2][2]]]) / determinant
  const z = determinant3([[matrix[0][0], matrix[0][1], right[0]], [matrix[1][0], matrix[1][1], right[1]], [matrix[2][0], matrix[2][1], right[2]]]) / determinant
  if (![x, y, z].every(Number.isFinite)) return null
  return [x + 0, y + 0, z + 0]
}

const triangleArea = (v0, v1, v2) => {
  const ux = v1[0] - v0[0]
  const uy = v1[1] - v0[1]
  const uz = v1[2] - v0[2]
  const vx = v2[0] - v0[0]
  const vy = v2[1] - v0[1]
  const vz = v2[2] - v0[2]
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
}

const triangleNormal = (v0, v1, v2) => {
  const ux = v1[0] - v0[0]
  const uy = v1[1] - v0[1]
  const uz = v1[2] - v0[2]
  const vx = v2[0] - v0[0]
  const vy = v2[1] - v0[1]
  const vz = v2[2] - v0[2]
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  const length = Math.hypot(nx, ny, nz)
  return length > 0 ? [nx / length, ny / length, nz / length] : [0, 0, 0]
}

/*
 * Convert the given polygons into a shared vertex / triangle mesh.
 * The polygons are convex, so a simple fan is enough.
 */
const toTriangleMesh = (polygons) => {
  const vertices = []
  const vertexIndex = new Map()
  const indexOf = (vertex) => {
    const key = `${vertex[0] + 0},${vertex[1] + 0},${vertex[2] + 0}`
    let index = vertexIndex.get(key)
    if (index === undefined) {
      index = vertices.length
      vertices.push([vertex[0] + 0, vertex[1] + 0, vertex[2] + 0])
      vertexIndex.set(key, index)
    }
    return index
  }

  const faces = []
  polygons.forEach((polygon) => {
    const indices = poly3.toPoints(polygon).map(indexOf)
    // drop repeated neighbours
    const unique = []
    for (let i = 0; i < indices.length; i++) {
      if (unique.length === 0 || unique[unique.length - 1] !== indices[i]) unique.push(indices[i])
    }
    if (unique.length > 1 && unique[0] === unique[unique.length - 1]) unique.pop()
    for (let i = 1; i < unique.length - 1; i++) faces.push([unique[0], unique[i], unique[i + 1]])
  })
  return { vertices, faces }
}

/*
 * Collect the vertices that lie on a bounding box plane.
 * These must not move, or the extents of the geometry would shrink.
 */
const collectPinnedVertices = (vertices, bounds) => {
  const pinned = new Set()
  const [minimum, maximum] = bounds
  vertices.forEach((vertex, index) => {
    for (let axis = 0; axis < 3; axis++) {
      if (Math.abs(vertex[axis] - minimum[axis]) < 1e-12 ||
        Math.abs(vertex[axis] - maximum[axis]) < 1e-12) {
        pinned.add(index)
        break
      }
    }
  })
  return pinned
}

/*
 * Decimate the given polygons with a quadric error tolerance.
 * @param {poly3[]} polygons - list of polygons
 * @param {Array[]} bounds - the min and max points of the geometry
 * @param {Number} tolerance - the maximum quadric error, in area-weighted distance
 * @returns {poly3[]} the decimated polygons
 */
const decimatePolygons = (polygons, bounds, tolerance) => {
  const { vertices, faces: initialFaces } = toTriangleMesh(polygons)
  let faces = initialFaces
  const [minimum, maximum] = bounds
  const pinned = collectPinnedVertices(vertices, bounds)

  // per vertex quadric
  const quadrics = vertices.map(() => new Array(QUADRIC_TERMS.length).fill(0))
  faces.forEach((face) => {
    const quadric = new Array(QUADRIC_TERMS.length).fill(0)
    planeQuadric(vertices[face[0]], vertices[face[1]], vertices[face[2]], quadric)
    face.forEach((index) => addQuadric(quadrics[index], quadric))
  })

  let guard = faces.length * 8
  while (guard-- > 0) {
    const vertexFaces = new Map()
    faces.forEach((face, faceIndex) => face.forEach((index) => {
      if (!vertexFaces.has(index)) vertexFaces.set(index, [])
      vertexFaces.get(index).push(faceIndex)
    }))

    const edgeFaces = new Map()
    faces.forEach((face, faceIndex) => {
      for (let i = 0; i < 3; i++) {
        const a = face[i]
        const b = face[(i + 1) % 3]
        const opposite = face[(i + 2) % 3]
        const key = a < b ? `${a},${b}` : `${b},${a}`
        if (!edgeFaces.has(key)) edgeFaces.set(key, [])
        edgeFaces.get(key).push({ faceIndex, opposite })
      }
    })

    let best = null
    edgeFaces.forEach((incidence, key) => {
      if (incidence.length !== 2) return
      const [first, second] = key.split(',')
      const u = Number(first)
      const v = Number(second)
      if (pinned.has(u) && pinned.has(v)) return

      // only allow collapses along a true two-manifold edge
      const facesOfU = vertexFaces.get(u)
      const facesOfV = vertexFaces.get(v)
      let shared = 0
      facesOfU.forEach((faceIndex) => { if (facesOfV.includes(faceIndex)) shared++ })
      if (shared !== 2) return

      const quadric = new Array(QUADRIC_TERMS.length).fill(0)
      addQuadric(quadric, quadrics[u])
      addQuadric(quadric, quadrics[v])

      // candidate target positions
      const candidates = []
      if (pinned.has(u)) {
        candidates.push({ target: u, source: v, position: vertices[u] })
      } else if (pinned.has(v)) {
        candidates.push({ target: v, source: u, position: vertices[v] })
      } else {
        const midpoint = [
          (vertices[u][0] + vertices[v][0]) / 2,
          (vertices[u][1] + vertices[v][1]) / 2,
          (vertices[u][2] + vertices[v][2]) / 2
        ]
        const optimal = optimalPosition(quadric)
        candidates.push({ target: u, source: v, position: midpoint })
        candidates.push({ target: u, source: v, position: vertices[u] })
        candidates.push({ target: u, source: v, position: vertices[v] })
        if (optimal) candidates.push({ target: u, source: v, position: optimal })
      }

      candidates.forEach((candidate) => {
        const position = [0, 0, 0]
        for (let axis = 0; axis < 3; axis++) {
          position[axis] = Math.min(maximum[axis], Math.max(minimum[axis], candidate.position[axis]))
        }
        const error = evaluateQuadric(quadric, [position[0], position[1], position[2], 1])
        if (!Number.isFinite(error) || error > tolerance) return

        const removed = new Set(incidence.map((entry) => entry.faceIndex))
        let valid = true
        const affected = vertexFaces.get(candidate.source).filter((faceIndex) => !removed.has(faceIndex))
        for (let i = 0; i < affected.length && valid; i++) {
          const face = faces[affected[i]]
          const replaced = [
            face[0] === candidate.source ? candidate.target : face[0],
            face[1] === candidate.source ? candidate.target : face[1],
            face[2] === candidate.source ? candidate.target : face[2]
          ]
          if (replaced[0] === replaced[1] || replaced[1] === replaced[2] || replaced[0] === replaced[2]) {
            valid = false
            break
          }
          const points = replaced.map((index) => index === candidate.target ? position : vertices[index])
          if (!(triangleArea(points[0], points[1], points[2]) > 1e-12)) {
            valid = false
            break
          }
          // keep the surface orientation
          const before = triangleNormal(vertices[face[0]], vertices[face[1]], vertices[face[2]])
          const after = triangleNormal(points[0], points[1], points[2])
          if (before[0] * after[0] + before[1] * after[1] + before[2] * after[2] <= 0) {
            valid = false
            break
          }
        }
        if (!valid) return

        if (!best || error < best.error) best = { error, target: candidate.target, source: candidate.source, position, removed }
      })
    })

    if (!best) break
    const { target, source, position, removed } = best
    faces = faces.filter((face, faceIndex) => !removed.has(faceIndex))
    vertices[target] = [position[0], position[1], position[2]]
    faces = faces.map((face) => face.map((index) => index === source ? target : index))
    addQuadric(quadrics[target], quadrics[source])
  }

  return faces.map((face) => poly3.create(face.map((index) => vertices[index])))
}

module.exports = decimatePolygons
