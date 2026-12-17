import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/view/feedback_dialog.dart';
import 'package:mindmine/modules/agents/view/join_world/join_world_dialog.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/agent_settings_dialog.dart';
import 'package:mindmine/modules/agents/view/settings_dialog/create_agent_dialog.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_service.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_downloader.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog_tab.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/import_dialog/import_schematic_dialog.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/pattern_pages.dart';
import 'package:mindmine/modules/patterns/view/patterns_screen.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../helpers/agent_fixtures.dart';
import '../helpers/bot_server_fakes.dart';
import '../helpers/local_model_fakes.dart';
import '../helpers/mocks.dart';
import '../helpers/model_sources_fixtures.dart';
import '../helpers/pattern_fixtures.dart';
import '../helpers/pump_app.dart';
import '../helpers/tester_localizations.dart';

Future<void> _pumpAgents(WidgetTester tester) async {
  final server = buildFakeMindServerService();
  await tester.pumpWholeApp(
    overrides: [mindServerServiceProvider.overrideWithValue(server)],
  );
  await tester.pumpAndSettle();
  await tester.receiveAgents(server);
}

Future<void> _pumpModelDialog(WidgetTester tester, ModelDialogTab tab) async {
  await tester.pumpApp(
    ModelDialog(initialTab: tab),
    overrides: [
      mindServerServiceProvider.overrideWithValue(buildModelDialogMindServer()),
      modelFilesServiceProvider.overrideWithValue(
        FakeModelFilesService(models: testLocalModels),
      ),
    ],
  );
  await tester.pumpAndSettle();
}

Future<void> _pumpPatternPages(WidgetTester tester, {String? agentName}) async {
  await tester.pumpApp(
    PatternPages(agentName: agentName, agentNames: testAgentNames),
    overrides: [
      mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
    ],
  );
  await tester.pumpAndSettle();
}

Future<void> _openPattern(WidgetTester tester, String name) async {
  await _pumpPatternPages(tester);
  await tester.tap(find.text(name).first);
  await tester.pump(const Duration(seconds: 1));
  await tester.pumpAndSettle();
}

Future<void> _openPenStructure(
  WidgetTester tester, {
  String Function(AppLocalizations l10n)? view,
}) async {
  await _openPattern(tester, 'pen');
  final opener = find.bySemanticsLabel(tester.l10n.structureEditLabel('pen'));
  await tester.ensureVisible(opener);
  await tester.tap(opener);
  await tester.pump(const Duration(seconds: 1));
  await tester.pumpAndSettle();
  if (view == null) return;
  await tester.tap(find.text(view(tester.l10n)));
  await tester.pumpAndSettle();
}

Future<void> _pumpImportDialog(WidgetTester tester, {Object? answer}) async {
  await tester.pumpApp(
    ImportSchematicDialog(
      agentName: null,
      agentNames: testAgentNames,
      entries: adaptPatterns(patternsJson),
    ),
    overrides: [
      mindServerServiceProvider.overrideWithValue(
        PatternsMindServer()..respond('import-schematic', answer),
      ),
      schematicFilePickerProvider.overrideWithValue(
        () async => const SchematicFile(
          fileName: 'house.schem',
          bytes: IListConst([1, 2, 3]),
        ),
      ),
    ],
  );
  await tester.pumpAndSettle();
  await tester.tap(find.text(tester.l10n.importChooseFile));
  await tester.pumpAndSettle();
}

const _narrowWindowSize = Size(600, 700);

Future<void> _openDrawerIfClosed(WidgetTester tester) async {
  final drawerButton = find.byIcon(Icons.menu);
  if (drawerButton.evaluate().isEmpty) return;
  await tester.tap(drawerButton);
  await tester.pumpAndSettle();
}

final _screenStates = <String, Future<void> Function(WidgetTester tester)>{
  'agents screen with no agent': (tester) async {
    await tester.pumpWholeApp();
    await tester.pumpAndSettle();
  },
  'agents screen with no server': (tester) async {
    await tester.pumpWholeApp(
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          buildFakeMindServerService(isConnected: false),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'agents screen': _pumpAgents,
  'agents screen with a name used in the game': (tester) async {
    final server = buildFakeMindServerService();
    await tester.pumpWholeApp(
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await tester.pumpAndSettle();
    await tester.receiveNameUsedInGameAgents(server);
  },
  'agents drawer on a narrow window': (tester) async {
    tester.view.physicalSize = _narrowWindowSize;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await _pumpAgents(tester);
    await _openDrawerIfClosed(tester);
  },
  'server menu': (tester) async {
    await tester.pumpWholeApp();
    await tester.pumpAndSettle();
    await _openDrawerIfClosed(tester);
    await tester.tap(find.byTooltip(tester.l10n.serverMenu));
    await tester.pumpAndSettle();
  },
  'shutdown confirmation': (tester) async {
    await tester.pumpWholeApp();
    await tester.pumpAndSettle();
    await _openDrawerIfClosed(tester);
    await tester.tap(find.byTooltip(tester.l10n.serverMenu));
    await tester.pumpAndSettle();
    await tester.tap(find.text(tester.l10n.fullShutdown));
    await tester.pumpAndSettle();
  },
  'agent removal confirmation': (tester) async {
    await _pumpAgents(tester);
    await tester.ensureVisible(find.text(tester.l10n.remove));
    await tester.tap(find.text(tester.l10n.remove));
    await tester.pumpAndSettle();
  },
  'feedback dialog': (tester) async {
    await tester.pumpApp(const FeedbackDialog(agentName: 'andy'));
    await tester.pumpAndSettle();
  },
  'feedback dialog with a refusal': (tester) async {
    await tester.pumpApp(
      const FeedbackDialog(agentName: 'andy'),
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          FakeMindServerService(
            responses: const IMapConst({
              'feedback-issue': {'error': 'Agent not found.'},
            }),
          ),
        ),
      ],
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text(tester.l10n.feedbackOpen));
    await tester.pumpAndSettle();
  },
  'agent creation dialog': (tester) async {
    await tester.pumpApp(const CreateAgentDialog());
    await tester.pumpAndSettle();
  },
  'agent settings dialog with no server': (tester) async {
    await tester.pumpApp(
      const AgentSettingsDialog(agentName: 'andy'),
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          buildFakeMindServerService(isConnected: false),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'agent settings dialog': (tester) async {
    await tester.pumpApp(const AgentSettingsDialog(agentName: 'andy'));
    await tester.pumpAndSettle();
  },
  'agent settings dialog with the advanced settings': (tester) async {
    await tester.pumpApp(const AgentSettingsDialog(agentName: 'andy'));
    await tester.pumpAndSettle();
    await tester.tap(find.text(tester.l10n.advancedSettings));
    await tester.pumpAndSettle();
  },
  'agent name editor': (tester) async {
    await _pumpAgents(tester);
    await tester.tap(find.byTooltip(tester.l10n.renameOf('andy')));
    await tester.pumpAndSettle();
  },
  'model setup screen': (tester) async {
    await tester.pumpWholeApp(
      overrides: [
        modelFilesServiceProvider.overrideWithValue(
          FakeModelFilesService(models: const IList.empty()),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'model setup screen with a failed download': (tester) async {
    await tester.pumpWholeApp(
      overrides: [
        modelFilesServiceProvider.overrideWithValue(
          FakeModelFilesService(
            models: const IList.empty(),
            downloadFailure: const ModelDownloadException(503),
          ),
        ),
      ],
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byType(FilledButton));
    await tester.pumpAndSettle();
  },
  'agents screen with a failed model server': (tester) async {
    await tester.pumpWholeApp(
      overrides: [
        modelFilesServiceProvider.overrideWithValue(
          FakeModelFilesService(models: testLocalModels),
        ),
        modelServerServiceProvider.overrideWithValue(
          FakeModelServerService(
            startFailure: const ModelServerException(testServerFailure),
          ),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'agents screen with a failed bot server': (tester) async {
    await tester.pumpWholeApp(
      overrides: [
        botServerServiceProvider.overrideWithValue(
          FakeBotServerService(
            startFailure: const BotServerException(testBotServerFailure),
          ),
        ),
        mindServerServiceProvider.overrideWithValue(
          buildFakeMindServerService(isConnected: false),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'model dialog on this computer': (tester) async {
    await _pumpModelDialog(tester, .local);
  },
  'model download confirmation': (tester) async {
    await tester.pumpApp(
      const ModelDialog(initialTab: .local),
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          buildModelDialogMindServer(),
        ),
        modelFilesServiceProvider.overrideWithValue(FakeModelFilesService()),
      ],
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Gemma 4 12B'));
    await tester.pumpAndSettle();
  },
  'model dialog with a local server': (tester) async {
    await _pumpModelDialog(tester, .server);
  },
  'model dialog with an online service': (tester) async {
    await _pumpModelDialog(tester, .service);
  },
  'world list dialog': (tester) async {
    await tester.pumpApp(
      const JoinWorldDialog(),
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          FakeMindServerService(
            responses: const IMapConst({
              'list-worlds': {
                'worlds': [
                  {
                    'host': '127.0.0.1',
                    'port': 55916,
                    'name': 'liandrox - New World',
                    'version': '1.21.8',
                  },
                ],
              },
            }),
          ),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'patterns screen': (tester) async {
    await tester.pumpApp(
      const PatternsScreen(agentNames: testAgentNames, leading: null),
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
      ],
    );
    await tester.pumpAndSettle();
  },
  'patterns screen under check': (tester) async {
    await tester.pumpApp(
      const PatternsScreen(agentNames: testAgentNames, leading: null),
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          FakeMindServerService(
            responses: IMap({'list-patterns': uncheckedPatternsJson}),
          ),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'patterns screen with no pattern': (tester) async {
    await tester.pumpApp(
      const PatternsScreen(agentNames: testAgentNames, leading: null),
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          FakeMindServerService(
            responses: const IMapConst({
              'list-patterns': {'patterns': <Object?>[]},
            }),
          ),
        ),
      ],
    );
    await tester.pumpAndSettle();
  },
  'patterns of a bot': (tester) => _pumpPatternPages(tester, agentName: 'andy'),
  'pattern page': (tester) => _openPattern(tester, 'pen'),
  'pattern page of a broken pattern': (tester) =>
      _openPattern(tester, 'starter_base'),
  'pattern deletion confirmation': (tester) async {
    await _openPattern(tester, 'pen');
    await tester.tap(find.text(tester.l10n.patternDelete));
    await tester.pumpAndSettle();
  },
  'pattern save bar': (tester) async {
    await _openPattern(tester, 'pen');
    await tester.enterText(
      find.widgetWithText(TextField, 'A fenced pen with a gate.'),
      'A pen for the cows.',
    );
    await tester.pumpAndSettle();
  },
  'new structure dialog': (tester) async {
    await _openPattern(tester, 'pen');
    await tester.ensureVisible(find.text(tester.l10n.structureNew));
    await tester.tap(find.text(tester.l10n.structureNew));
    await tester.pumpAndSettle();
  },
  'structure rename dialog': (tester) async {
    await _openPattern(tester, 'pen');
    final actions = find.byTooltip(tester.l10n.structureActions('pen'));
    await tester.ensureVisible(actions);
    await tester.tap(actions);
    await tester.pumpAndSettle();
    await tester.tap(find.text(tester.l10n.structureRename));
    await tester.pumpAndSettle();
  },
  'pattern page with a step of choices selected': (tester) async {
    await _openPattern(tester, 'pen');
    final herd = find.text('herd').first;
    await tester.ensureVisible(herd);
    await tester.tap(herd);
    await tester.pumpAndSettle();
  },
  'pattern page renamed': (tester) async {
    await _openPattern(tester, 'pen');
    await tester.enterText(
      find.widgetWithText(TextField, 'pen').first,
      'paddock',
    );
    await tester.pumpAndSettle();
  },
  'structure editor from the top': _openPenStructure,
  'structure editor from the front': (tester) =>
      _openPenStructure(tester, view: (l10n) => l10n.structureViewFront),
  'structure editor in 3D': (tester) =>
      _openPenStructure(tester, view: (l10n) => l10n.structureViewSolid),
  'structure editor with a zone selected': (tester) async {
    await _openPenStructure(tester);
    await tester.tap(find.text('{wood}_fence'));
    await tester.pumpAndSettle();
  },
  'schematic import dialog': _pumpImportDialog,
  'schematic import summary': (tester) async {
    await _pumpImportDialog(
      tester,
      answer: const {
        'success': true,
        'pattern': {'name': 'house', 'doc': '', 'owner': 'shared'},
        'cells': 120,
        'parts': 3,
      },
    );
    await tester.tap(find.text(tester.l10n.importConfirm));
    await tester.pumpAndSettle();
  },
};

void main() {
  group('Accessibility', () {
    for (final MapEntry(key: name, value: pumpScreen)
        in _screenStates.entries) {
      testWidgets('$name has large and labelled tap targets', (tester) async {
        final semantics = tester.ensureSemantics();
        await pumpScreen(tester);
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        semantics.dispose();
      });

      testWidgets('$name fits a text twice as large', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = 2;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

        await pumpScreen(tester);

        expect(tester.takeException(), isNull);
      });
    }
  });
}
