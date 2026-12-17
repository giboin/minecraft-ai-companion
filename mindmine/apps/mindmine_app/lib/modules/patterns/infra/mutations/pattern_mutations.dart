import 'dart:async';
import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/schematic_import.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_answer.dart';

typedef SchematicImportAnswer = ({
  SchematicImport? done,
  PatternChangeRefused? refusal,
});

final importSchematicMutation = Mutation<SchematicImportAnswer>();
final savePatternMutation = Mutation<PatternChange>();
final deletePatternMutation = Mutation<PatternChange>();

Future<SchematicImportAnswer> runImportSchematic(
  MutationTarget target, {
  required SchematicFile file,
  required String name,
  required String doc,
  required String? agentName,
}) => importSchematicMutation.run(target, (tsx) async {
  final answer = adaptSchematicImport(
    await requestMindServerAnswer(
      tsx,
      'import-schematic',
      [
        {
          'data': base64Encode(file.bytes.unlockView),
          'file_name': file.fileName,
          'name': name,
          'doc': doc,
          'bot': agentName,
        },
      ].lock,
    ),
  );
  if (answer.done != null) tsx.get(patternsProvider.notifier).refresh();

  return answer;
});

Future<PatternChange> runSavePattern(
  MutationTarget target, {
  required PatternDocument document,
  required String? agentName,
  required String? replaces,
}) => savePatternMutation.run(target, (tsx) async {
  final change = adaptPatternChange(
    await requestMindServerAnswer(
      tsx,
      'save-pattern',
      [document.unlockView, agentName, replaces].lock,
    ),
  );
  if (change is PatternChangeDone) tsx.get(patternsProvider.notifier).refresh();

  return change;
});

Future<PatternChange> runDeletePattern(
  MutationTarget target,
  PatternEntry entry,
) => deletePatternMutation.run(target, (tsx) async {
  final change = adaptPatternChange(
    await requestMindServerAnswer(
      tsx,
      'delete-pattern',
      [entry.name, entry.agentName].lock,
    ),
  );
  if (change is PatternChangeDone) tsx.get(patternsProvider.notifier).refresh();

  return change;
});
