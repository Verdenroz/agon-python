/**
 * AGONStruct Format Encoder - Pure JavaScript Implementation
 *
 * Faithful port of crates/agon-core/src/formats/struct_fmt.rs
 * Matches Rust implementation exactly for use in browser playground.
 */

(function() {
'use strict';

const INDENT = '  ';

// ============================================================================
// Shape detection
// ============================================================================

/**
 * Get shape (sorted primitive field names) of an object
 * CRITICAL: Matches Rust get_shape() logic (lines 151-159)
 * Only includes fields with primitive values (NOT objects or arrays)
 */
function getShape(obj) {
  const fields = Object.keys(obj)
    .filter(k => {
      const v = obj[k];
      // Only include primitive fields (matching Rust: !v.is_object() && !v.is_array())
      return !(typeof v === 'object' && v !== null);
    })
    .sort();
  return fields;
}

/**
 * Collect all shapes from data and count occurrences
 * Matches Rust detect_shapes() and collect_shapes() (lines 161-185)
 */
function detectShapes(data) {
  const shapes = new Map();

  function collectShapes(val) {
    if (Array.isArray(val)) {
      for (const item of val) {
        collectShapes(item);
      }
    } else if (typeof val === 'object' && val !== null) {
      const shape = getShape(val);
      if (shape.length > 0) {
        const shapeKey = shape.join(',');
        shapes.set(shapeKey, (shapes.get(shapeKey) || 0) + 1);
      }
      for (const v of Object.values(val)) {
        collectShapes(v);
      }
    }
  }

  collectShapes(data);
  return shapes;
}

/**
 * Generate struct name from field names
 * Matches Rust generate_struct_name() logic (lines 207-235)
 * Takes first letter of each field (up to 4), adds counter on collision
 */
function generateStructName(fields, usedNames) {
  // Take first letter of each field, truncate to 4 chars max
  let baseName = fields
    .map(f => f.charAt(0).toUpperCase())
    .slice(0, 4)
    .join('');

  // Fallback if empty
  if (baseName.length === 0) {
    baseName = 'S';
  }

  // Add counter on collision
  let name = baseName;
  let counter = 1;
  while (usedNames.has(name)) {
    counter++;
    name = `${baseName}${counter}`;
  }
  usedNames.add(name);
  return name;
}

/**
 * Create struct definitions from detected shapes
 * Matches Rust create_struct_definitions() logic (lines 187-203)
 */
function createStructDefinitions(shapes, minOccurrences = 3, minFields = 2) {
  const defs = [];
  const usedNames = new Set();

  for (const [shapeKey, count] of shapes.entries()) {
    const fields = shapeKey.split(',');
    if (count >= minOccurrences && fields.length >= minFields) {
      const name = generateStructName(fields, usedNames);
      defs.push({ name, fields, optional: [], parents: [] });
    }
  }

  return defs;
}

/**
 * Build struct registry from definitions
 * Matches Rust register_struct() logic (lines 237-269)
 */
function buildRegistry(structDefs) {
  const registry = new Map();

  for (const { name, fields, optional, parents } of structDefs) {
    const allFields = [];

    // Resolve parent fields (for inheritance, though not used in basic case)
    for (const parentName of parents) {
      const parentDef = registry.get(parentName);
      if (parentDef) {
        for (const f of parentDef.fields) {
          if (!allFields.includes(f)) {
            allFields.push(f);
          }
        }
      }
    }

    // Add own fields
    for (const f of fields) {
      if (!allFields.includes(f)) {
        allFields.push(f);
      }
    }

    registry.set(name, { fields: allFields, optional, parents });
  }

  return registry;
}

// ============================================================================
// Encoding helpers
// ============================================================================

/**
 * Check if a string needs quoting
 * Matches Rust needs_quote() logic (lines 298-332)
 */
function needsQuote(s) {
  if (s === '' || s.length === 0) {
    return true;
  }

  // Leading/trailing whitespace
  if (s.trim() !== s) {
    return true;
  }

  // Struct format special chars (CRITICAL: includes comma, colon, parens)
  if (s.includes(',') || s.includes(':') || s.includes('(') || s.includes(')') ||
      s.includes('\n') || s.includes('\\') || s.includes('"')) {
    return true;
  }

  // Special prefixes
  const first = s.charAt(0);
  if (first === '@' || first === '#' || first === '-') {
    return true;
  }

  // Boolean/null keywords
  const lower = s.toLowerCase();
  if (lower === 'true' || lower === 'false' || lower === 'null') {
    return true;
  }

  // Looks like a number
  const asInt = parseInt(s, 10);
  const asFloat = parseFloat(s);
  if ((!isNaN(asInt) && String(asInt) === s) ||
      (!isNaN(asFloat) && String(asFloat) === s)) {
    return true;
  }

  return false;
}

/**
 * Format a primitive value with quoting if needed
 * Matches Rust format_primitive() logic (lines 275-295)
 */
function formatPrimitive(val) {
  if (val === null || val === undefined) {
    return 'null';
  }

  if (typeof val === 'boolean') {
    return val ? 'true' : 'false';
  }

  if (typeof val === 'number') {
    return String(val);
  }

  if (typeof val === 'string') {
    if (needsQuote(val)) {
      const escaped = val
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n');
      return `"${escaped}"`;
    }
    return val;
  }

  return JSON.stringify(val);
}

/**
 * Find matching struct for an object
 * CRITICAL: Matches Rust find_matching_struct() logic (lines 334-357)
 * Only returns a match if ALL values are primitives
 */
function findMatchingStruct(obj, registry) {
  // Object must have only primitive values to use struct encoding
  // If it has nested objects/arrays, we can't use struct templates
  for (const v of Object.values(obj)) {
    if (typeof v === 'object' && v !== null) {
      return null; // has nested object or array
    }
  }

  const shape = getShape(obj);
  if (shape.length === 0) {
    return null;
  }

  const shapeKey = shape.join(',');

  // Find struct with matching shape
  for (const [name, def] of registry.entries()) {
    const defShape = [...def.fields].sort().join(',');
    if (defShape === shapeKey) {
      return name;
    }
  }

  return null;
}

/**
 * Encode an array
 * Matches Rust encode_array() logic (lines 375-412)
 */
function encodeArray(arr, lines, depth, registry) {
  const indent = INDENT.repeat(depth);

  if (arr.length === 0) {
    lines.push(`${indent}[0]:`);
    return;
  }

  lines.push(`${indent}[${arr.length}]:`);

  for (const item of arr) {
    if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
      // Only use struct template if ALL fields are primitives
      const hasNested = Object.values(item).some(v => typeof v === 'object' && v !== null);

      if (!hasNested) {
        const structName = findMatchingStruct(item, registry);
        if (structName) {
          const def = registry.get(structName);
          const values = def.fields.map(f => {
            const val = item[f];
            return val !== undefined ? formatPrimitive(val) : '';
          });
          lines.push(`${indent}  - ${structName}(${values.join(', ')})`);
          continue;
        }
      }

      // No struct match - use list item format
      encodeListItem(item, lines, depth + 1, registry);
    } else {
      lines.push(`${indent}  - ${formatPrimitive(item)}`);
    }
  }
}

/**
 * Encode a list item object
 * Matches Rust encode_list_item() logic (lines 414-464)
 */
function encodeListItem(obj, lines, depth, registry) {
  const indent = INDENT.repeat(depth);
  let first = true;

  for (const [k, v] of Object.entries(obj)) {
    const prefix = first ? `${indent}- ` : `${indent}  `;
    first = false;

    // Check if value can use a struct
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      const structName = findMatchingStruct(v, registry);
      if (structName) {
        const def = registry.get(structName);
        const values = def.fields.map(f => {
          const val = v[f];
          return val !== undefined ? formatPrimitive(val) : '';
        });
        lines.push(`${prefix}${k}: ${structName}(${values.join(', ')})`);
        continue;
      }
    }

    // Regular encoding
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      lines.push(`${prefix}${k}:`);
      encodeObject(v, lines, depth + 2, registry, null);
    } else if (Array.isArray(v)) {
      lines.push(`${prefix}${k}:`);
      encodeArray(v, lines, depth + 2, registry);
    } else {
      lines.push(`${prefix}${k}: ${formatPrimitive(v)}`);
    }
  }
}

/**
 * Encode an object
 * Matches Rust encode_object() logic (lines 466-516)
 */
function encodeObject(obj, lines, depth, registry, name) {
  const indent = INDENT.repeat(depth);
  let actualDepth = depth;

  if (name) {
    lines.push(`${indent}${name}:`);
    actualDepth += 1;
  }

  const actualIndent = INDENT.repeat(actualDepth);

  for (const [k, v] of Object.entries(obj)) {
    // Check if value can use a struct
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      const structName = findMatchingStruct(v, registry);
      if (structName) {
        const def = registry.get(structName);
        const values = def.fields.map(f => {
          const val = v[f];
          return val !== undefined ? formatPrimitive(val) : '';
        });
        lines.push(`${actualIndent}${k}: ${structName}(${values.join(', ')})`);
        continue;
      }
    }

    // Regular encoding
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      encodeObject(v, lines, actualDepth, registry, k);
    } else if (Array.isArray(v)) {
      lines.push(`${actualIndent}${k}`);
      encodeArray(v, lines, actualDepth + 1, registry);
    } else {
      lines.push(`${actualIndent}${k}: ${formatPrimitive(v)}`);
    }
  }
}

/**
 * Encode a value (dispatcher)
 * Matches Rust encode_value() logic (lines 359-373)
 */
function encodeValue(val, lines, depth, registry) {
  const indent = INDENT.repeat(depth);

  // Primitives
  if (val === null || val === undefined ||
      typeof val === 'boolean' ||
      typeof val === 'number' ||
      typeof val === 'string') {
    lines.push(`${indent}${formatPrimitive(val)}`);
    return;
  }

  // Array
  if (Array.isArray(val)) {
    encodeArray(val, lines, depth, registry);
    return;
  }

  // Object
  if (typeof val === 'object' && val !== null) {
    encodeObject(val, lines, depth, registry, null);
    return;
  }
}

/**
 * Encode data to AGONStruct format
 * Matches Rust encode() function (lines 43-92)
 *
 * @param {*} data - JSON-serializable data
 * @param {boolean} includeHeader - Whether to include @AGON struct header
 * @returns {string} Encoded AGONStruct string
 */
function encode(data, includeHeader = false) {
  const lines = [];

  // Detect shapes and create struct definitions
  const shapes = detectShapes(data);
  const structDefs = createStructDefinitions(shapes, 3, 2);

  // Build registry
  const registry = buildRegistry(structDefs);

  if (includeHeader) {
    lines.push('@AGON struct');
    lines.push('');
  }

  // Emit struct definitions
  if (structDefs.length > 0) {
    for (const { name, fields, optional, parents } of structDefs) {
      const fieldsStr = fields.map(f =>
        optional.includes(f) ? `${f}?` : f
      );

      if (parents.length === 0) {
        lines.push(`@${name}: ${fieldsStr.join(', ')}`);
      } else {
        lines.push(`@${name}(${parents.join(', ')}): ${fieldsStr.join(', ')}`);
      }
    }
    lines.push('');
  }

  encodeValue(data, lines, 0, registry);

  return lines.join('\n');
}

// Export for browser and Node.js
if (typeof window !== 'undefined') {
  window.AGONStruct = { encode };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { encode };
}

})(); // End IIFE
