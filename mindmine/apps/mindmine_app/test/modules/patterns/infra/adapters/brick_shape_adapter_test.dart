import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/brick_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/brick_shape_adapter.dart';

void main() {
  test('reads the bricks and the kind of each argument', () {
    expect(
      adaptBrickShapes(const {
        'schema': {
          'bricks': [
            {
              'name': 'goto',
              'args': [
                {'name': 'place', 'kind': 'place', 'optional': false},
                {'name': 'within', 'kind': 'number', 'optional': true},
                {'name': 'odd', 'kind': 'colour', 'optional': false},
                {'name': 'broken'},
              ],
            },
            {'name': 'nothing'},
          ],
        },
      }),
      equals([
        const BrickShape(
          name: 'goto',
          arguments: IListConst([
            BrickArgumentShape(name: 'place', kind: .place, isOptional: false),
            BrickArgumentShape(name: 'within', kind: .number, isOptional: true),
            BrickArgumentShape(name: 'odd', kind: .word, isOptional: false),
          ]),
        ),
      ]),
    );
  });

  test('reads no brick from a wrong answer', () {
    expect(adaptBrickShapes(const {'schema': {}}), isEmpty);
    expect(adaptBrickShapes(null), isEmpty);
  });
}
