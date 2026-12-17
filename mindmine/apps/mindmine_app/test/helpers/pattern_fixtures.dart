import 'package:fast_immutable_collections/fast_immutable_collections.dart';

import 'mocks.dart';

const testAgentNames = IListConst(['andy', 'bob']);

const _penSide = 5;
const _gateRight = 2;

const penDocumentJson = <String, Object?>{
  'format': 1,
  'name': 'pen',
  'doc': 'A fenced pen with a gate.',
  'params': {
    'width': {'default': 5, 'min': 3, 'max': 15, 'doc': 'Inside width'},
    'wood': {
      'choices': ['oak', 'spruce'],
      'default': 'oak',
    },
  },
  'structures': {
    'pen': {
      'boxes': [
        {
          'block': 'cobblestone',
          'from': [0, 0, 0],
          'to': ['=width - 1', 0, 4],
        },
        {
          'block': '{wood}_fence',
          'from': [0, 1, 0],
          'to': ['=width - 1', 1, 4],
        },
        {
          'block': 'air',
          'from': [1, 1, 1],
          'to': ['=width - 2', 1, 3],
        },
        {
          'block': '{wood}_fence_gate',
          'from': [2, 1, 0],
          'to': [2, 1, 0],
        },
      ],
    },
  },
  'steps': [
    {'type': 'obtain', 'item': 'oak_fence', 'count': 20},
    {'type': 'structure', 'name': 'pen'},
    {'type': 'herd', 'animal': 'cow'},
  ],
};

const starterBaseDocumentJson = <String, Object?>{
  'format': 1,
  'name': 'starter_base',
  'doc': 'A first shelter.',
  'steps': [
    {'type': 'obtain', 'item': 'stone_axe', 'count': 1},
  ],
};

const _starterBaseProblems = [
  {'path': '/steps/0/item', 'message': 'stone_axe is not an item'},
];

final _penCells = [
  for (var right = 0; right < _penSide; right++)
    for (var forward = 0; forward < _penSide; forward++) ...[
      {'x': right, 'y': 0, 'z': forward, 'block': 'cobblestone', 'box': 0},
      if (right == _gateRight && forward == 0)
        {'x': right, 'y': 1, 'z': forward, 'block': 'oak_fence_gate', 'box': 3}
      else if (right == 0 ||
          forward == 0 ||
          right == _penSide - 1 ||
          forward == _penSide - 1)
        {'x': right, 'y': 1, 'z': forward, 'block': 'oak_fence', 'box': 1},
    ],
];

final penLayoutJson = <String, Object?>{
  'success': true,
  'cells': _penCells,
  'marks': {
    'gate': [_gateRight, 1, 0],
  },
  'args': {'width': 5, 'wood': 'oak'},
};

const _libraryPen = {
  'name': 'pen',
  'doc': 'A fenced pen of a given size, with a gate.',
  'owner': 'library',
  'params': {
    'width': {'default': 3, 'min': 3, 'max': 15},
  },
  'steps': [
    {'type': 'structure', 'name': 'pen'},
  ],
};

const _libraryField = {
  'name': 'field',
  'doc': 'A field of a given crop and size.',
  'owner': 'library',
  'params': {
    'crop': {
      'choices': ['wheat', 'carrot'],
      'default': 'wheat',
    },
  },
};

const _prepareNether = {
  'name': 'prepare_nether',
  'doc': 'What to take along before a trip to the nether.',
  'owner': 'default',
};

const _sharedPen = {
  'name': 'pen',
  'doc': 'A fenced pen with a gate.',
  'owner': 'shared',
  'params': {
    'width': {'default': 5, 'min': 3, 'max': 15},
    'wood': {
      'choices': ['oak', 'spruce'],
      'default': 'oak',
    },
  },
  'steps': [
    {'type': 'obtain', 'item': 'oak_fence', 'count': 20},
    {'type': 'structure', 'name': 'pen'},
    {'type': 'herd', 'animal': 'cow'},
  ],
};

const _starterBase = {
  'name': 'starter_base',
  'doc': 'A first shelter.',
  'owner': 'bot',
  'bot': 'andy',
  'problems': _starterBaseProblems,
};

const patternsJson = {
  'patterns': [
    _libraryPen,
    _libraryField,
    _prepareNether,
    _sharedPen,
    _starterBase,
  ],
};

final uncheckedPatternsJson = {
  'patterns': [
    for (final entry in patternsJson['patterns']!) {...entry, 'problems': null},
  ],
};

const stepSchemaJson = {
  'schema': {
    'steps': [
      {
        'properties': {
          'type': {'const': 'obtain'},
          'item': {'type': 'string'},
          'count': {'type': 'integer'},
        },
        'required': ['type', 'item'],
      },
      {
        'properties': {
          'type': {'const': 'structure'},
          'name': {'type': 'string'},
        },
        'required': ['type', 'name'],
      },
      {
        'properties': {
          'type': {'const': 'herd'},
          'animal': {
            'anyOf': [
              {'const': 'cow'},
              {'const': 'sheep'},
              {'const': 'pig'},
            ],
          },
        },
        'required': ['type', 'animal'],
      },
      {
        'properties': {
          'type': {'const': 'do'},
          'pattern': {'type': 'string'},
          'args': {'type': 'object'},
        },
        'required': ['type', 'pattern'],
      },
      {
        'properties': {
          'type': {'const': 'script'},
          'ensures': {'type': 'object'},
          'do': {'type': 'array'},
        },
        'required': ['type', 'ensures', 'do'],
      },
    ],
    'bricks': [
      {
        'name': 'place',
        'args': [
          {'name': 'block', 'kind': 'name', 'optional': false},
          {'name': 'at', 'kind': 'place', 'optional': false},
        ],
      },
      {
        'name': 'say',
        'args': [
          {'name': 'text', 'kind': 'text', 'optional': false},
        ],
      },
    ],
  },
};

const _patternNamesJson = {
  'names': {
    'items': [
      {'name': 'cobblestone', 'block': true},
      {'name': 'oak_fence', 'block': true},
      {'name': 'oak_fence_gate', 'block': true},
      {'name': 'stick'},
    ],
    'overlay': 'potion_overlay',
    'many': <Object?>[],
    'fields': {'item': 'item'},
  },
};

final _documentsByName = {
  'pen': penDocumentJson,
  'starter_base': starterBaseDocumentJson,
};

final _problemsByName = {'starter_base': _starterBaseProblems};

class PatternsMindServer extends FakeMindServerService {
  PatternsMindServer({super.isConnected})
    : super(
        responses: IMap({
          'list-patterns': patternsJson,
          'pattern-schema': stepSchemaJson,
          'pattern-names': _patternNamesJson,
          'layout-structure': penLayoutJson,
          'save-pattern': const {'success': true},
          'delete-pattern': const {'success': true},
        }),
      );

  @override
  Future<Object?> request(
    String event,
    IList<Object?> arguments, {
    Duration timeout = const Duration(seconds: 10),
  }) async {
    final answer = await super.request(event, arguments);

    return switch ((event, arguments.firstOrNull)) {
      ('read-pattern', final String name) => {
        'success': true,
        'pattern': _documentsByName[name],
      },
      ('check-pattern', {'name': final String name}) => {
        'problems': _problemsByName[name] ?? const <Object?>[],
      },
      _ => answer,
    };
  }
}
