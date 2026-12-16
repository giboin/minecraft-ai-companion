import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_preview.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

final _parameters = parametersOf(_pen);

final _pen = IMap<String, Object?>(const {
  'name': 'pen',
  'params': {
    'width': {'default': 5, 'min': 3, 'max': 15},
    'wood': {
      'default': 'oak',
      'choices': ['oak', 'birch'],
    },
    'gate': {'default': true},
  },
});

void main() {
  group('parameterRange', () {
    test('gives the bounds of a number', () {
      expect(
        parameterRange(_parameters.get('width') ?? const IMapConst({})),
        equals((minimum: 3, maximum: 15)),
      );
    });

    test('gives nothing without two bounds or with equal bounds', () {
      expect(
        parameterRange(_parameters.get('wood') ?? const IMapConst({})),
        isNull,
      );
      expect(parameterRange(IMap(const {'min': 4, 'max': 4})), isNull);
    });
  });

  test('sizeParameters keeps the numbers only', () {
    expect(sizeParameters(_parameters), equals(['width']));
  });

  group('previewArgs', () {
    test('keeps the values of the parameters of the pattern, trimmed', () {
      expect(
        previewArgs(_pen, IMap(const {'width': ' 7 ', 'height': '4'})),
        equals(IMap(const {'width': '7'})),
      );
    });

    test('leaves out an empty value', () {
      expect(previewArgs(_pen, IMap(const {'width': '  '})), isEmpty);
    });
  });

  test('withPreviewDefaults writes the values as defaults', () {
    final document = withPreviewDefaults(
      _pen,
      IMap(const {'width': '7', 'wood': 'birch', 'gate': '', 'height': '4'}),
    );

    expect(
      parametersOf(document)
          .map((name, parameter) => MapEntry(name, parameter[defaultKey])),
      equals(IMap(const {'width': 7, 'wood': 'birch', 'gate': true})),
    );
  });
}
