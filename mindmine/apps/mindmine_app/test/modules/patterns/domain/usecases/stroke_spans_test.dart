import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/stroke_spans.dart';

CellPosition _at(int right, {int up = 0, int forward = 0}) =>
    (right: right, up: up, forward: forward);

void main() {
  test('gives no span for an empty stroke', () {
    expect(strokeSpans(const []), isEmpty);
  });

  test('gives one span of one cell for one cell', () {
    expect(strokeSpans([_at(3)]), equals([(from: _at(3), to: _at(3))]));
  });

  test('gives one span for a straight run along the right', () {
    expect(
      strokeSpans([_at(2), _at(0), _at(1), _at(1)]),
      equals([(from: _at(0), to: _at(2))]),
    );
  });

  test('cuts a run where a cell is missing', () {
    expect(
      strokeSpans([_at(0), _at(1), _at(3), _at(-1)]),
      equals([(from: _at(-1), to: _at(1)), (from: _at(3), to: _at(3))]),
    );
  });

  test('gives one span a line, from the lowest and nearest line', () {
    expect(
      strokeSpans([
        _at(0, up: 1),
        _at(0, forward: 2),
        _at(1, forward: 2),
        _at(0, forward: -1),
      ]),
      equals([
        (from: _at(0, forward: -1), to: _at(0, forward: -1)),
        (from: _at(0, forward: 2), to: _at(1, forward: 2)),
        (from: _at(0, up: 1), to: _at(0, up: 1)),
      ]),
    );
  });
}
