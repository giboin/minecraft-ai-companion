import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';

import 'mocks.dart';
import 'model_sources_fixtures.dart';

const defaultPersona = 'Friendly and to the point.';

const settingSpecsText =
    '''
{
  "profile": {
    "type": "object",
    "description": "The profile",
    "default": {"name": "andy", "persona": "$defaultPersona"}
  },
  "host": {"type": "string", "label": "Server address", "description": "The server host", "default": "127.0.0.1"},
  "port": {"type": "number", "description": "The server port", "default": 55916},
  "load_memory": {"type": "boolean", "description": "Load the memory", "default": false},
  "only_chat_with": {"type": "array", "description": "Agents to chat with", "default": []}
}
''';

const andySettingsJson = <String, dynamic>{
  'profile': {'name': 'andy', 'persona': 'A cheerful companion.'},
  'host': '127.0.0.1',
  'port': 55916,
  'load_memory': true,
  'only_chat_with': <String>[],
};

const agentsStatusJson = [
  <String, dynamic>{'name': 'andy', 'in_game': true, 'socket_connected': true},
  <String, dynamic>{'name': 'bob', 'in_game': false, 'socket_connected': true},
  <String, dynamic>{
    'name': 'carl',
    'in_game': false,
    'socket_connected': false,
  },
];

const nameUsedInGameAgentsStatusJson = [
  <String, dynamic>{
    'name': 'andy',
    'in_game': false,
    'socket_connected': false,
    'offline_reason': 'name_taken',
  },
];

const agentStatesJson = <String, dynamic>{
  'andy': {
    'gameplay': {
      'position': {'x': 12.5, 'y': 64, 'z': -3.25},
      'gamemode': 'survival',
      'health': 18,
      'healthMax': 20,
      'hunger': 20,
      'hungerMax': 20,
      'biome': 'plains',
    },
    'action': {'current': 'mine sand', 'kind': 'acting'},
    'inventory': {
      'counts': {'sand': 12, 'oak_log': 3},
      'stacksUsed': 2,
      'totalSlots': 46,
      'storageSlots': 36,
      'equipment': {
        'helmet': 'iron_helmet',
        'chestplate': null,
        'leggings': null,
        'boots': null,
        'mainHand': 'sand',
      },
    },
  },
};

FakeMindServerService buildFakeMindServerService({bool isConnected = true}) =>
    FakeMindServerService(
      isConnected: isConnected,
      texts: const IMapConst({
        '/settings_spec.json': settingSpecsText,
        '/model_sources.json': modelSourcesText,
      }),
      responses: const IMapConst({
        'get-settings': {'settings': andySettingsJson},
        'create-agent': {
          'success': false,
          'reason': 'name_taken',
          'error': 'An agent is already named andy.',
        },
        'rename-agent': {
          'success': false,
          'reason': 'name_taken',
          'error': 'An agent is already named bob.',
        },
      }),
    );

extension ReceiveAgents on WidgetTester {
  Future<void> receiveAgents(FakeMindServerService server) async {
    server.receive('agents-status', agentsStatusJson);
    await pumpAndSettle();
    server
      ..receive('state-update', agentStatesJson)
      ..receive('bot-output', ['andy', 'On my way!']);
    await pumpAndSettle();
  }

  Future<void> receiveNameUsedInGameAgents(FakeMindServerService server) async {
    server.receive('agents-status', nameUsedInGameAgentsStatusJson);
    await pumpAndSettle();
  }
}
