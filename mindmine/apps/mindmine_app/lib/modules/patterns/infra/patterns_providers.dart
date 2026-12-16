import 'dart:async';
import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_names_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_shape_adapter.dart';
import 'package:mindmine/modules/patterns/infra/schematic_file_picker.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'patterns_providers.g.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The first list makes the bot check every pattern: it takes a few seconds.
const _listTimeout = Duration(seconds: 30);

@riverpod
class Patterns extends _$Patterns {
  @override
  Future<IList<PatternEntry>> build() async {
    ref.watch(mindServerConnectionProvider);
    final service = ref.watch(mindServerServiceProvider);

    return adaptPatterns(
      await service.request(
        'list-patterns',
        const IList.empty(),
        timeout: _listTimeout,
      ),
    );
  }

  void refresh() => ref.invalidateSelf();
}

@riverpod
Future<IList<StepShape>> stepShapes(Ref ref) async {
  final service = ref.watch(mindServerServiceProvider);

  return adaptStepShapes(
    await service.request('pattern-schema', const IList.empty()),
  );
}

@riverpod
Future<PatternNames> patternNames(Ref ref, String? agentName) async {
  final service = ref.watch(mindServerServiceProvider);

  return adaptPatternNames(
    await service.request('pattern-names', [agentName].lock),
  );
}

@riverpod
Future<PatternDocument?> patternDocument(Ref ref, PatternEntry entry) async {
  final service = ref.watch(mindServerServiceProvider);

  return adaptPatternDocument(
    await service.request(
      'read-pattern',
      [entry.name, ownerKeys[entry.owner], entry.agentName].lock,
    ),
  );
}

@riverpod
Future<IList<PatternProblem>> patternProblems(
  Ref ref, {
  required String documentText,
  required String? agentName,
}) async {
  final service = ref.watch(mindServerServiceProvider);
  final Object? document;
  try {
    document = jsonDecode(documentText);
  } on FormatException catch (error) {
    return [PatternProblem(path: '/', message: error.message)].lock;
  }
  final response = await service.request(
    'check-pattern',
    [document, agentName].lock,
    timeout: _listTimeout,
  );

  return switch (response) {
    {'problems': final problems} => adaptProblems(problems),
    _ => const IList.empty(),
  };
}

@riverpod
SchematicFilePicker schematicFilePicker(Ref _) => pickSchematicFile;
