import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';

final downloadModelMutation = Mutation<void>();
final importModelMutation = Mutation<void>();
final selectModelMutation = Mutation<void>();
final modelServerMutation = Mutation<void>();

Future<void> runDownloadRecommendedModel(MutationTarget target) async {
  importModelMutation.reset(target);
  try {
    await downloadModelMutation.run(target, (tsx) async {
      final progress = tsx.get(modelDownloadProgressProvider.notifier);
      try {
        await tsx
            .get(modelFilesServiceProvider)
            .download(recommendedModelUri, fileName: recommendedModelFileName)
            .forEach(progress.show);
      } finally {
        progress.show(null);
      }
      await tsx.get(localModelsProvider.notifier).reload();
      tsx
          .get(selectedModelNameProvider.notifier)
          .select(modelNameOfFile(recommendedModelFileName));
    });
  } on Exception {
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The state of the mutation shows the failure to the view.
  }
}

Future<void> runImportModel(MutationTarget target) async {
  downloadModelMutation.reset(target);
  try {
    await importModelMutation.run(target, (tsx) async {
      final sourcePath = await tsx.get(modelFilePickerProvider)();
      if (sourcePath == null) return;
      final model = await tsx
          .get(modelFilesServiceProvider)
          .importModel(sourcePath);
      await tsx.get(localModelsProvider.notifier).reload();
      tsx.get(selectedModelNameProvider.notifier).select(model.name);
    });
  } on Exception {
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The state of the mutation shows the failure to the view.
  }
}

Future<void> runSelectModel(MutationTarget target, LocalModel model) {
  return selectModelMutation.run(target, (tsx) async {
    tsx.get(selectedModelNameProvider.notifier).select(model.name);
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
