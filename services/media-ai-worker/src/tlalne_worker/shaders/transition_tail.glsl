void main() {
#ifndef TRACK_MATTE
  // Incluso con desvanecido o destellos, ningún píxel del otro clip debe filtrarse en los extremos.
  if (progress <= 0.0 || progress >= 1.0) {
    color = un(both(uv, progress));
    return;
  }
#endif
  color = un(clamp(tx(uv), 0.0, 1.0));
}
