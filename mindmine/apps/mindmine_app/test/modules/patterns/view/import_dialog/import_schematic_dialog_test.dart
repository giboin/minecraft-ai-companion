import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/import_dialog/import_schematic_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/pattern_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const _file = SchematicFile(
  fileName: 'My House.schem',
  bytes: IListConst([1, 2, 3]),
);

const _importedJson = {
  'success': true,
  'pattern': {
    'name': 'my_house',
    'doc': 'A small house of oak.',
    'owner': 'shared',
    'params': {
      'wood': {
        'choices': ['oak', 'spruce'],
        'default': 'oak',
      },
    },
  },
  'cells': 120,
  'parts': 3,
  'renamed': {'grass_path': 4},
  'left_out': {'piston_head': 2},
  'states_dropped': {'redstone_wire': 6},
  'restarted': ['andy', 'bob'],
};

const _refusedJson = {
  'error': 'The file is not a schematic.',
  'problems': [
    {'path': '/blocks', 'message': 'no block palette'},
  ],
};

extension on WidgetTester {
  Future<PatternsMindServer> pumpImportDialog(
    WindowConfigData variant, {
    Object? answer,
  }) async {
    final server = PatternsMindServer()..respond('import-schematic', answer);
    await pumpApp(
      ImportSchematicDialog(
        agentName: null,
        agentNames: testAgentNames,
        entries: adaptPatterns(patternsJson),
      ),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(server),
        schematicFilePickerProvider.overrideWithValue(() async => _file),
      ],
    );
    await pumpAndSettle();

    return server;
  }

  Future<void> chooseFile() async {
    await tap(find.text(l10n.importChooseFile));
    await pumpAndSettle();
  }

  Future<void> import() async {
    await tap(find.text(l10n.importConfirm));
    await pumpAndSettle();
  }
}

void main() {
  group('ImportSchematicDialog', () {
    testAdaptiveWidgets('keeps the import off until a file is chosen', (
      tester,
      variant,
    ) async {
      await tester.pumpImportDialog(variant);

      expect(
        tester
            .widget<FilledButton>(
              find.widgetWithText(FilledButton, tester.l10n.importConfirm),
            )
            .onPressed,
        isNull,
      );
    });

    testAdaptiveWidgets('names the pattern after the file chosen', (
      tester,
      variant,
    ) async {
      await tester.pumpImportDialog(variant);

      await tester.chooseFile();

      expect(find.text('My House.schem'), findsOneWidget);
      expect(find.widgetWithText(TextField, 'my_house'), findsOneWidget);
    });

    testAdaptiveWidgets('sends the file and shows what the bot made of it', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpImportDialog(
        variant,
        answer: _importedJson,
      );
      await tester.chooseFile();
      server.emittedEvents.clear();

      await tester.import();

      expect(
        server.emittedEvents.firstOrNull,
        equals([
          'import-schematic',
          {
            'data': 'AQID',
            'file_name': 'My House.schem',
            'name': 'my_house',
            'doc': '',
            'bot': null,
          },
        ]),
      );
      await tester.expectGolden<ImportSchematicDialog>(variant, suffix: 'done');
    });

    testAdaptiveWidgets('shows the refusal of the server', (
      tester,
      variant,
    ) async {
      await tester.pumpImportDialog(variant, answer: _refusedJson);
      await tester.chooseFile();

      await tester.import();

      expect(find.text('The file is not a schematic.'), findsOneWidget);
      expect(
        find.textContaining('no block palette', findRichText: true),
        findsOneWidget,
      );
    });

    group('renders', () {
      testAdaptiveWidgets('the form with no file', (tester, variant) async {
        await tester.pumpImportDialog(variant);

        await tester.expectGolden<ImportSchematicDialog>(
          variant,
          suffix: 'form',
        );
      });

      testAdaptiveWidgets('the form with a file', (tester, variant) async {
        await tester.pumpImportDialog(variant);
        await tester.chooseFile();

        await tester.expectGolden<ImportSchematicDialog>(
          variant,
          suffix: 'file',
        );
      });

      testAdaptiveWidgets('the refusal', (tester, variant) async {
        await tester.pumpImportDialog(variant, answer: _refusedJson);
        await tester.chooseFile();
        await tester.import();

        await tester.expectGolden<ImportSchematicDialog>(
          variant,
          suffix: 'refused',
        );
      });
    });
  });
}
