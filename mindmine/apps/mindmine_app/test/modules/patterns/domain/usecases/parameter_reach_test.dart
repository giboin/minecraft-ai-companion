import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/usecases/parameter_reach.dart';

const _pen = IMapConst<String, Object?>({
  'boxes': [
    {
      'block': 'fence',
      'from': [0, 0, 0],
      'to': ['=width - 1', 0, '=length - 1'],
    },
    {
      'block': '{wood}_planks',
      'from': [1, 0, 1],
      'to': [2, 0, 2],
    },
    {
      'block': 'fence_gate',
      'from': ['=width / 2', 0, 0],
      'to': ['=width / 2', 0, 0],
    },
  ],
  'marks': {
    'gate': ['=width / 2', 0, 0],
    'corner': [0, 0, 0],
  },
});

void main() {
  group('parametersRead', () {
    test('reads the names of a formula', () {
      expect(
        parametersRead('=width - length / 2'),
        equals({'width', 'length'}),
      );
    });

    test('reads the names in braces of a block', () {
      expect(parametersRead('{wood}_stairs'), equals({'wood'}));
    });

    test('reads no name in a number or a plain block', () {
      expect(parametersRead('4'), isEmpty);
      expect(parametersRead('oak_fence'), isEmpty);
      expect(parametersRead(''), isEmpty);
    });

    test('takes no word of a block without the formula mark', () {
      expect(parametersRead('width_fence'), isEmpty);
    });
  });

  group('structureReach', () {
    test('gives the sides that a size moves, and the marks', () {
      final reach = structureReach(_pen, 'width');

      expect(reach.boxes.map((box) => box.box), equals([0, 2]));
      expect(
        reach.boxes.firstOrNull?.corners,
        equals([(corner: 'to', axis: 0)]),
      );
      expect(
        reach.boxes.lastOrNull?.corners,
        equals([(corner: 'from', axis: 0), (corner: 'to', axis: 0)]),
      );
      expect(reach.marks, equals(['gate']));
    });

    test('gives the boxes whose block a choice fills', () {
      final reach = structureReach(_pen, 'wood');

      expect(
        reach.boxes,
        equals([
          (
            box: 1,
            corners: const IListConst<CornerAxis>([]),
            isBlockChosen: true,
          ),
        ]),
      );
      expect(reach.marks, isEmpty);
    });

    test('gives nothing for a parameter that no box reads', () {
      final reach = structureReach(_pen, 'height');

      expect(reach.boxes, isEmpty);
      expect(reach.marks, isEmpty);
    });

    test('gives nothing for a structure with no box', () {
      final reach = structureReach(const IMap.empty(), 'width');

      expect(reach.boxes, isEmpty);
      expect(reach.marks, isEmpty);
    });
  });

  test('boxParameters gives the names of the block and the corners', () {
    final box = IMap<String, Object?>(const {
      'block': '=wood',
      'from': [0, 0, 0],
      'to': ['=width - 1', 0, '=length - 1'],
    });

    expect(boxParameters(box), equals({'wood', 'width', 'length'}));
  });

  test('cornerFormulas gives the far edge, the edge before and the middle', () {
    expect(
      cornerFormulas('width'),
      equals(['=width - 1', '=width - 2', '=width / 2']),
    );
  });

  test('formulaLabel shows a formula without its mark', () {
    expect(formulaLabel('=width - 1'), equals('width - 1'));
    expect(formulaLabel('7'), equals('7'));
  });

  group('cornerValue', () {
    const span = (
      from: (right: 1, up: 2, forward: 3),
      to: (right: 7, up: 8, forward: 9),
    );

    test('reads the corner on its axis', () {
      expect(cornerValue(span, (corner: 'from', axis: 1)), equals(2));
      expect(cornerValue(span, (corner: 'to', axis: 0)), equals(7));
      expect(cornerValue(span, (corner: 'to', axis: 2)), equals(9));
    });

    test('gives nothing for an axis out of the three', () {
      expect(cornerValue(span, (corner: 'to', axis: 3)), isNull);
    });
  });
}
