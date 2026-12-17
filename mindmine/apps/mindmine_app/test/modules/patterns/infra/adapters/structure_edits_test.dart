import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';

final _document = IMap<String, Object?>(const {
  'name': 'farm',
  'structures': {
    'pen': {
      'base': 1,
      'boxes': [
        {
          'block': 'oak_fence',
          'from': [0, 0, 0],
          'to': ['=width - 1', 0, 4],
          'facing': 'north',
        },
        'fence',
      ],
    },
    'barn': {'layers': <Object?>[]},
    'well': 'water',
  },
  'steps': [
    {'type': 'structure', 'name': 'pen'},
  ],
});

final _pen = structureOf(_document, 'pen');
final _fence = boxesOf(_pen).firstOrNull ?? const IMap<String, Object?>.empty();

void main() {
  group('the structures', () {
    test('structureNames gives the names of the structures', () {
      expect(structureNames(_document), equals(['pen', 'barn', 'well']));
      expect(structureNames(const IMap.empty()), isEmpty);
      expect(structureNames(IMap(const {'structures': 'pen'})), isEmpty);
    });

    test(
      'structureOf gives an empty structure when it is missing or wrong',
      () {
        expect(structureOf(_document, 'well'), isEmpty);
        expect(structureOf(_document, 'house'), isEmpty);
        expect(structureOf(const IMap.empty(), 'pen'), isEmpty);
      },
    );

    test('withStructure changes one structure and keeps the others', () {
      final document = withStructure(
        _document,
        'barn',
        IMap(const {'base': 2}),
      );

      expect(structureOf(document, 'barn'), equals(IMap(const {'base': 2})));
      expect(structureOf(document, 'pen'), equals(_pen));
      expect(structureNames(document), equals(['pen', 'barn', 'well']));
    });

    test('withStructure adds the first structure', () {
      expect(
        structureNames(
          withStructure(const IMap.empty(), 'pen', const IMap.empty()),
        ),
        equals(['pen']),
      );
    });

    test('hasLayers tells a structure in layers', () {
      expect(hasLayers(structureOf(_document, 'barn')), isTrue);
      expect(hasLayers(_pen), isFalse);
    });
  });

  group('the boxes', () {
    test('boxesOf leaves out a box that is not an object', () {
      expect(boxesOf(_pen), hasLength(1));
      expect(boxesOf(const IMap.empty()), isEmpty);
      expect(boxesOf(IMap(const {'boxes': 'fence'})), isEmpty);
    });

    test('withBoxes writes the boxes back', () {
      final boxes = [_fence, _fence].lock;

      expect(boxesOf(withBoxes(_pen, boxes)), equals(boxes));
    });

    test('withBoxes removes the key with no box', () {
      expect(
        withBoxes(_pen, const IList.empty()).containsKey('boxes'),
        isFalse,
      );
    });

    test(
      'cellBox gives a box of one cell, with a facing when there is one',
      () {
        expect(
          cellBox('stone', (right: 1, up: -2, forward: 3), facing: null).unlock,
          equals(const {
            'block': 'stone',
            'from': [1, -2, 3],
            'to': [1, -2, 3],
          }),
        );
        expect(
          cellBox('stone', (
            right: 0,
            up: 0,
            forward: 0,
          ), facing: 'east')[facingKey],
          equals('east'),
        );
      },
    );

    test('boxText writes a value as text, and nothing as an empty text', () {
      expect(boxText(_fence, blockKey), equals('oak_fence'));
      expect(boxText(IMap(const {'block': 4}), blockKey), equals('4'));
      expect(boxText(_fence, 'state'), isEmpty);
    });

    test('withBoxText writes a text and removes an empty one', () {
      expect(
        withBoxText(_fence, facingKey, 'south')[facingKey],
        equals('south'),
      );
      expect(
        withBoxText(_fence, facingKey, '').containsKey(facingKey),
        isFalse,
      );
    });
  });

  group('the corners', () {
    test('cornerText writes a number or a formula of the corner', () {
      expect(cornerText(_fence, toKey, 0), equals('=width - 1'));
      expect(cornerText(_fence, toKey, 2), equals('4'));
    });

    test('cornerText gives an empty text out of the corner', () {
      expect(cornerText(_fence, toKey, 3), isEmpty);
      expect(cornerText(_fence, 'state', 0), isEmpty);
      expect(cornerText(IMap(const {'to': '0'}), toKey, 0), isEmpty);
    });

    test('cornerText gives an empty text for a negative axis', () {
      expect(cornerText(_fence, toKey, -1), isEmpty);
    });

    test('withCorner writes a number or a trimmed formula', () {
      expect(
        withCorner(_fence, toKey, 2, ' 7 ')[toKey],
        equals(['=width - 1', 0, 7]),
      );
      expect(
        withCorner(_fence, fromKey, 0, ' =width / 2 ')[fromKey],
        equals(['=width / 2', 0, 0]),
      );
    });

    test('withCorner starts a missing corner at zero', () {
      expect(
        withCorner(const IMap.empty(), fromKey, 1, '3')[fromKey],
        equals([0, 3, 0]),
      );
    });

    test('withCorner keeps the corner for an axis out of the corner', () {
      expect(
        withCorner(_fence, toKey, 3, '7')[toKey],
        equals(['=width - 1', 0, 4]),
      );
    });

    test('withCorner keeps the corner for a negative axis', () {
      expect(
        withCorner(_fence, toKey, -1, '7')[toKey],
        equals(['=width - 1', 0, 4]),
      );
    });
  });

  group('the base', () {
    test('baseText writes the base, and nothing as an empty text', () {
      expect(baseText(_pen), equals('1'));
      expect(baseText(const IMap.empty()), isEmpty);
    });

    test('withBase writes a number or a trimmed formula', () {
      expect(withBase(_pen, ' -2 ')['base'], equals(-2));
      expect(withBase(_pen, ' =height ')['base'], equals('=height'));
    });

    test('withBase removes the base of an empty text', () {
      expect(withBase(_pen, '  ').containsKey('base'), isFalse);
    });
  });

  group('isStructureName', () {
    test('takes a free name in small letters, digits and underscores', () {
      expect(isStructureName(_document, 'house_2'), isTrue);
      expect(isStructureName(_document, 'h' * 40), isTrue);
    });

    test('refuses a name that is taken', () {
      expect(isStructureName(_document, 'pen'), isFalse);
    });

    test('refuses a name that is empty, too long or wrongly written', () {
      expect(isStructureName(_document, ''), isFalse);
      expect(isStructureName(_document, 'h' * 41), isFalse);
      expect(isStructureName(_document, '2house'), isFalse);
      expect(isStructureName(_document, 'House'), isFalse);
      expect(isStructureName(_document, 'my house'), isFalse);
    });
  });

  test(
    'withNewStructure adds an empty structure and the step that builds it',
    () {
      final document = withNewStructure(_document, 'house');

      expect(structureOf(document, 'house'), isEmpty);
      expect(structureNames(document), contains('house'));
      expect(
        stepsOf(document),
        equals([
          IMap<String, Object?>(const {'type': 'structure', 'name': 'pen'}),
          IMap<String, Object?>(const {'type': 'structure', 'name': 'house'}),
        ]),
      );
    },
  );

  test('renames a structure and the steps that build it', () {
    final document = withStructureRenamed(_document, 'pen', 'paddock');

    expect(structureNames(document), equals(['paddock', 'barn', 'well']));
    expect(structureOf(document, 'paddock'), equals(_pen));
    expect(
      stepsOf(document),
      equals([
        IMap<String, Object?>(const {'type': 'structure', 'name': 'paddock'}),
      ]),
    );
  });

  test('removes a structure and the steps that build it', () {
    final document = withoutStructure(_document, 'pen');

    expect(structureNames(document), equals(['barn', 'well']));
    expect(stepsOf(document), isEmpty);
  });
}
