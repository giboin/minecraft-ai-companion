import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:path/path.dart' as path;

final downloadModelMutation = Mutation<void>();
final importModelMutation = Mutation<void>();
final selectModelMutation = Mutation<void>();

Future<void> runDownloadRecommendedModel(MutationTarget target) {
  return downloadModelMutation.run(target, (tsx) async {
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
        .select(path.basenameWithoutExtension(recommendedModelFileName));
  });
}

Future<void> runImportModel(MutationTarget target) {
  return importModelMutation.run(target, (tsx) async {
    final sourcePath = await tsx.get(modelFilePickerProvider)();
    if (sourcePath == null) return;
    final model = await tsx
        .get(modelFilesServiceProvider)
        .importModel(sourcePath);
    await tsx.get(localModelsProvider.notifier).reload();
    tsx.get(selectedModelNameProvider.notifier).select(model.name);
  });
}

Future<void> runSelectModel(MutationTarget target, LocalModel model) {
  return selectModelMutation.run(target, (tsx) async {
    tsx.get(selectedModelNameProvider.notifier).select(model.name);
  });
}
