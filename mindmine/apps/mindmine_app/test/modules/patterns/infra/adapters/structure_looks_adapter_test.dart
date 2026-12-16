import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/block_look.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_looks_adapter.dart';

const _corners = [
  [0, 1, 1],
  [1, 1, 1],
  [1, 1, 0.5],
  [0, 1, 0],
];
const _uv = [
  [0, 0],
  [16, 0],
  [16, 8.5],
  [0, 16],
];

Map<String, Object?> _faceWith(Map<String, Object?> fields) => {
  'corners': _corners,
  'uv': _uv,
  'texture': 'block/grass_block_top',
  ...fields,
};

LookFace? _faceOf(Map<String, Object?> face) => adaptStructureLooks({
  'success': true,
  'looks': {
    'grass_block': {
      'faces': [face],
      'full': true,
    },
  },
  'cells': <Object?>[],
})?.looks['grass_block']?.faces.firstOrNull;

void main() {
  test('structureCellJson writes the cell as the server reads it', () {
    expect(
      structureCellJson(
        StructureCell(
          position: (right: 1, up: -2, forward: 3),
          block: 'oak_stairs',
          facing: 'north',
          state: IMap(const {'half': 'top'}),
          box: 4,
        ),
      ),
      equals({
        'x': 1,
        'y': -2,
        'z': 3,
        'block': 'oak_stairs',
        'facing': 'north',
        'state': {'half': 'top'},
      }),
    );
  });

  group('adaptStructureLooks', () {
    test('reads a face with its corners, texture points, tint and side', () {
      expect(
        _faceOf(_faceWith({'tint': '#79C05A', 'hiddenBy': 'up'})),
        equals(
          LookFace(
            corners: const <LookPoint>[
              (right: 0, up: 1, forward: 1),
              (right: 1, up: 1, forward: 1),
              (right: 1, up: 1, forward: 0.5),
              (right: 0, up: 1, forward: 0),
            ].lock,
            texturePoints: const <TexturePoint>[
              (across: 0, down: 0),
              (across: 16, down: 0),
              (across: 16, down: 8.5),
              (across: 0, down: 16),
            ].lock,
            texture: 'block/grass_block_top',
            tint: 0xFF79C05A,
            hiddenBy: .up,
          ),
        ),
      );
    });

    test('reads no tint and no side when they are wrong', () {
      final face = _faceOf(_faceWith({'tint': '79C05A', 'hiddenBy': 'north'}));

      expect(face?.tint, isNull);
      expect(face?.hiddenBy, isNull);
      expect(_faceOf(_faceWith({'tint': '#green'}))?.tint, isNull);
      expect(_faceOf(_faceWith({'tint': 0xFF00FF00}))?.tint, isNull);
    });

    test('leaves out a corner or a texture point that is wrong', () {
      final face = _faceOf(
        _faceWith({
          'corners': [
            [0, 1, 1],
            [0, 1],
            ['0', 1, 1],
          ],
          'uv': [
            [0, 0, 0],
            [16, 16],
          ],
        }),
      );

      expect(face?.corners, equals([(right: 0, up: 1, forward: 1)]));
      expect(face?.texturePoints, equals([(across: 16, down: 16)]));
    });

    test('leaves out a face or a look with a missing field', () {
      final looks = adaptStructureLooks({
        'success': true,
        'looks': {
          'stone': {
            'faces': [
              _faceWith({}),
              {'corners': _corners, 'uv': _uv},
              'face',
            ],
            'full': true,
          },
          'glass': {'faces': <Object?>[]},
          'water': 'still',
        },
        'cells': <Object?>[],
      });

      expect(looks?.looks.keys, equals(['stone']));
      expect(looks?.looks['stone']?.faces, hasLength(1));
      expect(looks?.looks['stone']?.isFull, isTrue);
    });

    test(
      'reads the look of each cell, and nothing for a key that is wrong',
      () {
        expect(
          adaptStructureLooks(const {
            'success': true,
            'looks': <String, Object?>{},
            'cells': ['stone', null, 4, 'glass'],
          })?.cellLooks,
          equals(['stone', null, null, 'glass']),
        );
      },
    );

    test('reads nothing from a refusal or an answer with a missing part', () {
      expect(adaptStructureLooks(null), isNull);
      expect(
        adaptStructureLooks(const {
          'success': false,
          'looks': <String, Object?>{},
          'cells': <Object?>[],
        }),
        isNull,
      );
      expect(
        adaptStructureLooks(const {
          'success': true,
          'looks': <String, Object?>{},
        }),
        isNull,
      );
    });
  });
}
