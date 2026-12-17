import 'dart:async';
import 'dart:convert';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_names_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_shape_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_layout_adapter.dart';
import 'package:mindmine/modules/patterns/infra/image_pixels.dart';
import 'package:mindmine/modules/patterns/infra/schematic_file_picker.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_service.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'patterns_providers.g.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The check of every pattern takes a few seconds on the bot.
const _checkTimeout = Duration(seconds: 30);

@riverpod
class Patterns extends _$Patterns {
  var _buildCount = 0;

  @override
  Future<IList<PatternEntry>> build() async {
    ref.watch(mindServerConnectionProvider);
    final service = ref.watch(mindServerServiceProvider);
    final buildNumber = ++_buildCount;

    final entries = adaptPatterns(
      await service.request('list-patterns', const IList.empty()),
    );
    if (entries.any((entry) => !entry.isChecked)) {
      unawaited(_replaceWithCheckedList(service, buildNumber));
    }

    return entries;
  }

  Future<void> _replaceWithCheckedList(
    MindServerService service,
    int buildNumber,
  ) async {
    if (!service.isConnected) return;
    final checked$ = await _checkedListOf(service);
    if (ref.mounted && buildNumber == _buildCount) state = checked$;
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
    timeout: _checkTimeout,
  );

  return switch (response) {
    {'problems': final problems} => adaptProblems(problems),
    _ => const IList.empty(),
  };
}

Future<AsyncValue<IList<PatternEntry>>> _checkedListOf(
  MindServerService service,
) async {
  try {
    return switch (await service.request(
      'check-patterns',
      const IList.empty(),
      timeout: _checkTimeout,
    )) {
      {'patterns': List<Object?>()} && final response => AsyncData(
        adaptPatterns(response),
      ),
      _ => .error(
        StateError('The bot did not check the patterns'),
        .current,
      ),
    };
  } on TimeoutException catch (error, stackTrace) {
    return .error(error, stackTrace);
  }
}

@riverpod
SchematicFilePicker schematicFilePicker(Ref _) => pickSchematicFile;

typedef PatternDraft = ({PatternDocument document, String? agentName});

@Riverpod(keepAlive: true)
class PatternDrafts extends _$PatternDrafts {
  @override
  IMap<PatternIdentity, PatternDraft> build() => const IMap.empty();

  void keep(PatternIdentity identity, PatternDraft draft) =>
      state = state.add(identity, draft);

  void drop(PatternIdentity identity) => state = state.remove(identity);
}

@riverpod
Future<StructureLayoutAnswer> structureLayout(
  Ref ref, {
  required String documentText,
  required String name,
  required IMap<String, String> args,
}) async {
  final service = ref.watch(mindServerServiceProvider);
  final Object? document;
  try {
    document = jsonDecode(documentText);
  } on FormatException catch (error) {
    return StructureNotLaidOut(error.message);
  }

  return adaptStructureLayout(
    await service.request(
      'layout-structure',
      [
        document,
        name,
        {
          for (final MapEntry(:key, :value) in args.entries)
            key: int.tryParse(value) ?? value,
        },
      ].lock,
    ),
  );
}

// ignore: mindmine_lints/avoid_comments, a workaround
// An icon that does not load fails again at each retry: the block takes the
// colour of its name.
Duration? _noRetry(int _, Object _) => null;

@Riverpod(retry: _noRetry)
Future<Color?> blockColor(
  Ref ref, {
  required String? agentName,
  required String block,
}) async {
  final pixels = await imagePixels(
    ref.watch(itemIconProvider(agentName: agentName, itemName: block)),
  );

  return pixels == null ? null : meanColor(pixels);
}
