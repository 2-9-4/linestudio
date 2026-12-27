# Gradient Math

Gradient Math evaluates scalar arithmetic independently at every point of a
2D field. A, B and C each have an optional field input and a numeric fallback
(A scalar, B scalar, C scalar). A connected field takes precedence. The numeric
fallbacks themselves accept scalar wires, such as a time/progress output.
With no fields connected the output is a constant field. Unused operands
don't contribute to the sampled expression or canvas shape.

New nodes return raw signed/unbounded values by default. Enable **clamp output**
to restrict the result to [0, 1]. Individual consumers and grayscale previews
may clamp independently. Version-1 nodes automatically migrate with output
clipping enabled, preserving their original behavior. The legacy **scale** and
**add scalar** choices always use B scalar, even if field B is connected.

## Operations

A is the primary value, B and C are additional operands. All trig and inverse
trig angles use radians; use radians/degrees to convert.

| Category | Operations |
| --- | --- |
| Arithmetic | add, subtract, multiply, divide, multiply add (A × B + C), power (A^B), reciprocal |
| Powers and logs | square, square root, inverse square root, cube root, exp, exp2, ln, log2, log10, logarithm (base B) |
| Magnitude | absolute, negate, sign, hypot (length of A, B), min, max, smooth min, smooth max |
| Trig | sin, cos, tan, asin, acos, atan, atan2 (y=A, x=B), sinh, cosh, tanh, asinh, acosh, atanh, radians, degrees |
| Rounding and repetition | floor, ceil, round, truncate, fraction, modulo, floored modulo, snap, wrap, ping pong |
| Comparison | less than, less equal, greater than, greater equal, equal, not equal, compare (within tolerance), step |
| Ranges and blending | clamp, saturate, smoothstep, lerp |
| Legacy aliases | scale, add scalar |

### Operand conventions

- **Modulo** is the signed remainder (truncating division); **floored modulo**
  uses floored division, so a positive B yields a nonnegative remainder.
- **Fraction** is A minus floor(A); **round** uses ties away from zero.
- **Snap** rounds down to a multiple of abs(B).
- **Wrap** repeats A in the half-open interval bounded by B and C. **Ping pong**
  reflects A back and forth across the interval from zero to abs(B).
- **Compare** returns 1 when abs(A - B) <= abs(C), else 0. Equal and not equal
  are exact comparisons. Other comparisons return 0 or 1.
- **Step** returns 1 for A >= B. **Smoothstep** applies cubic easing to A between
  B and C (including reversed endpoints); coincident endpoints give a step.
- **Clamp** bounds A between B and C (in either order). **Saturate** bounds A
  to [0, 1] regardless of the clamp-output setting.
- **Lerp** interpolates A toward B with factor C; extrapolation is allowed.
- **Smooth min/max** use C as the polynomial smoothing radius; nonpositive C
  gives ordinary min/max.

Division by zero, invalid real-valued operations (e.g. square root of a
negative number) and nonfinite results return zero. This keeps NaN and
infinity out of downstream geometry and exports.

## Example

To create a signed sinusoidal field from a repeating gradient, multiply
it by a scalar of 6.283185 (2π) using Gradient Math, connect that output
to a second Gradient Math set to **sin**, and leave output clipping off.
An optional third node with **multiply add**, B scalar 0.5 and C scalar 0.5,
maps the result from [-1, 1] to [0, 1].
