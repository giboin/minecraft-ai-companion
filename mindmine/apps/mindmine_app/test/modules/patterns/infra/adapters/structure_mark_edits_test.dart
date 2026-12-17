import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_mark_edits.dart';

final _pen = IMap<String, Object?>(const {
  'base': 0,
  'marks': {
    'gate': ['=width / 2', 0, 0],
    'corner': [0, 0, 0],
    'well': '=centre',
  },
});

void main() {
  group('marksOf', () {
    test('reads the marks of the structure', () {
      expect(marksOf(_pen).keys, equals(['gate', 'corner', 'well']));
    });

    test('reads no mark when they are missing or wrong', () {
      expect(marksOf(const IMap.empty()), isEmpty);
      expect(marksOf(IMap(const {'marks': 'gate'})), isEmpty);
    });
  });

  group('withMark', () {
    test('adds a mark at the position', () {
      expect(
        marksOf(
          withMark(const IMap.empty(), 'door', (right: 1, up: -2, forward: 3)),
        ).unlock,
        equals({
          'door': [1, -2, 3],
        }),
      );
    });

    test('moves a mark that is there', () {
      expect(
        marksOf(withMark(_pen, 'corner', (right: 4, up: 0, forward: 4)))
            .unlock['corner'],
        equals([4, 0, 4]),
      );
    });
  });

  group('withoutMark', () {
    test('removes the mark and keeps the others', () {
      expect(
        marksOf(withoutMark(_pen, 'gate')).keys,
        equals(['corner', 'well']),
      );
    });

    test('removes the key of the marks with the last mark', () {
      final structure = withMark(IMap(const {'base': 0}), 'door', (
        right: 0,
        up: 0,
        forward: 0,
      ));

      expect(withoutMark(structure, 'door'), equals(IMap(const {'base': 0})));
    });

    test('keeps the structure for a mark that is not there', () {
      expect(marksOf(withoutMark(_pen, 'door')), equals(marksOf(_pen)));
    });
  });

  group('isMarkName', () {
    test('takes a free name in small letters, digits and underscores', () {
      expect(isMarkName(_pen, 'door_2'), isTrue);
      expect(isMarkName(_pen, 'd' * 40), isTrue);
    });

    test(
      'refuses a name that is taken, empty, too long or wrongly written',
      () {
        expect(isMarkName(_pen, 'gate'), isFalse);
        expect(isMarkName(_pen, ''), isFalse);
        expect(isMarkName(_pen, 'd' * 41), isFalse);
        expect(isMarkName(_pen, '_door'), isFalse);
        expect(isMarkName(_pen, 'Door'), isFalse);
      },
    );
  });

  group('withMarkRenamed', () {
    test('renames the mark and keeps its place', () {
      expect(
        marksOf(withMarkRenamed(_pen, 'corner', 'post')).keys,
        equals(['gate', 'post', 'well']),
      );
    });

    test('keeps the structure for a name that is taken or wrong', () {
      expect(withMarkRenamed(_pen, 'corner', 'gate'), equals(_pen));
      expect(withMarkRenamed(_pen, 'corner', 'Post'), equals(_pen));
      expect(withMarkRenamed(_pen, 'corner', 'corner'), equals(_pen));
    });

    test('keeps the marks for a mark that is not there', () {
      expect(
        marksOf(withMarkRenamed(_pen, 'door', 'post')).keys,
        equals(['gate', 'corner', 'well']),
      );
    });
  });

  group('freeMarkName', () {
    test('gives the first free numbered name', () {
      expect(freeMarkName(const IMap.empty()), equals('mark_1'));
      expect(freeMarkName(_pen), equals('mark_1'));
    });

    test('skips the numbered names that are taken', () {
      final structure = IMap<String, Object?>(const {
        'marks': {
          'mark_1': [0, 0, 0],
          'mark_3': [0, 0, 0],
        },
      });

      expect(freeMarkName(structure), equals('mark_2'));
    });

    test('gives the name after the last when all are taken', () {
      final structure = IMap<String, Object?>(const {
        'marks': {
          'mark_2': [0, 0, 0],
          'mark_1': [0, 0, 0],
        },
      });

      expect(freeMarkName(structure), equals('mark_3'));
    });
  });

  group('markText', () {
    test('writes the value of the axis', () {
      expect(markText(_pen, 'gate', 0), equals('=width / 2'));
      expect(markText(_pen, 'corner', 2), equals('0'));
    });

    test('writes a mark that is a formula on the first axis only', () {
      expect(markText(_pen, 'well', 0), equals('=centre'));
      expect(markText(_pen, 'well', 1), isEmpty);
    });

    test('writes nothing for a missing mark or an axis out of the mark', () {
      expect(markText(_pen, 'door', 0), isEmpty);
      expect(markText(_pen, 'gate', 3), isEmpty);
    });

    test('writes nothing for a negative axis', () {
      expect(markText(_pen, 'gate', -1), isEmpty);
    });
  });

  group('withMarkAxis', () {
    test('writes a number or a trimmed formula on the axis', () {
      expect(
        marksOf(withMarkAxis(_pen, 'gate', 2, ' 4 ')).unlock['gate'],
        equals(['=width / 2', 0, 4]),
      );
      expect(
        marksOf(withMarkAxis(_pen, 'corner', 0, ' =width ')).unlock['corner'],
        equals(['=width', 0, 0]),
      );
    });

    test('starts a missing or a formula mark at zero', () {
      expect(
        marksOf(withMarkAxis(_pen, 'door', 1, '3')).unlock['door'],
        equals([0, 3, 0]),
      );
      expect(
        marksOf(withMarkAxis(_pen, 'well', 0, '1')).unlock['well'],
        equals([1, 0, 0]),
      );
    });

    test('keeps the mark for an axis out of the mark', () {
      expect(
        marksOf(withMarkAxis(_pen, 'corner', 3, '7')).unlock['corner'],
        equals([0, 0, 0]),
      );
    });

    test('keeps the mark for a negative axis', () {
      expect(
        marksOf(withMarkAxis(_pen, 'corner', -1, '7')).unlock['corner'],
        equals([0, 0, 0]),
      );
    });
  });

  test('markNamesOf gives the marks of every structure', () {
    final document = IMap<String, Object?>({
      'structures': {
        'pen': _pen.unlock,
        'well': const {
          'marks': {
            'bucket': [0, 0, 0],
          },
        },
      },
    });

    expect(markNamesOf(document), equals(['gate', 'corner', 'well', 'bucket']));
  });
}
