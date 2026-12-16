import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';
import 'package:mindmine/modules/local_model/domain/models/model_test.dart';
import 'package:mindmine/modules/local_model/infra/adapters/bots_model_adapter.dart';
import 'package:mindmine/modules/local_model/infra/adapters/model_test_adapter.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/shared/services/browser/browser_providers.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

const _modelTestTimeout = Duration(minutes: 2);

final downloadModelMutation = Mutation<void>();
final importModelMutation = Mutation<void>();
final selectModelMutation = Mutation<ModelTest>();
final testModelMutation = Mutation<ModelTest>();
final modelServerMutation = Mutation<void>();
final openModelGuideMutation = Mutation<void>();

Future<Object?> _requestModelAnswer(
  MutationTransaction tsx,
  String event,
  ModelChoice choice,
  String? key,
) async {
  final service = tsx.get(mindServerServiceProvider);
  if (!service.isConnected) return null;
  try {
    return await service.request(
      event,
      [modelChoiceToJson(choice), key].lock,
      timeout: _modelTestTimeout,
    );
  } on TimeoutException {
    return null;
  }
}

Future<ModelTest> _setModel(
  MutationTransaction tsx,
  ModelChoice choice,
  String? key,
) async {
  final test = adaptSetModelAnswer(
    await _requestModelAnswer(tsx, 'set-model', choice, key),
  );
  if (test.result != .failed) {
    tsx.get(savedBotsModelProvider.notifier).refresh();
  }

  return test;
}

bool isModelFileBusy(
  MutationState<void> download,
  MutationState<void> import,
) => switch ((download, import)) {
  (MutationPending(), _) || (_, MutationPending()) => true,
  _ => false,
};

Future<bool> runDownloadModel(
  MutationTarget target,
  KnownModelFile file,
) async {
  importModelMutation.reset(target);
  try {
    await downloadModelMutation.run(target, (tsx) async {
      final progress = tsx.get(modelDownloadProgressProvider.notifier);
      try {
        await tsx
            .get(modelFilesServiceProvider)
            .download(file.uri, fileName: file.fileName)
            .forEach(
              (download) => progress.show((
                modelName: file.modelName,
                download: download,
              )),
            );
      } finally {
        progress.show(null);
      }
      await tsx.get(localModelsProvider.notifier).reload();
    });

    return true;
  } on Exception {
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The state of the mutation shows the failure to the view.
    return false;
  }
}

Future<void> runImportModel(MutationTarget target) async {
  downloadModelMutation.reset(target);
  try {
    await importModelMutation.run(target, (tsx) async {
      final sourcePath = await tsx.get(modelFilePickerProvider)();
      if (sourcePath == null) return;
      await tsx.get(modelFilesServiceProvider).importModel(sourcePath);
      await tsx.get(localModelsProvider.notifier).reload();
    });
  } on Exception {
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The state of the mutation shows the failure to the view.
  }
}

Future<ModelTest> runTestModel(
  MutationTarget target,
  ModelChoice choice, {
  required String? key,
}) {
  return testModelMutation.run(
    target,
    (tsx) async => adaptModelTest(
      await _requestModelAnswer(tsx, 'test-model', choice, key),
    ),
  );
}

Future<ModelTest> runSelectModel(
  MutationTarget target,
  ModelChoice choice, {
  required String? key,
}) {
  return selectModelMutation.run(target, (tsx) => _setModel(tsx, choice, key));
}

Future<void> runOpenModelGuide(MutationTarget target, Uri guideUri) {
  return openModelGuideMutation.run(target, (tsx) async {
    await tsx.get(browserOpenerProvider)(guideUri);
  });
}

Future<void> runRestartModelServer(MutationTarget target) {
  return modelServerMutation.run(target, (tsx) async {
    tsx.get(modelServerRestartsProvider.notifier).restart();
  });
}

Future<void> runStopModelServer(MutationTarget target) {
  return modelServerMutation.run(
    target,
    (tsx) => tsx.get(modelServerServiceProvider).stop(),
  );
}
