using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace Concordia.Editor
{
    /// <summary>
    /// AN-01 Mixamo 110 -> Humanoid (batchmode). Run on the build
    /// machine against the railed clip files:
    ///   Unity -batchmode -quit -projectPath &lt;unity-client&gt;
    ///     -executeMethod Concordia.Editor.MixamoHumanoidBatch.Run
    ///     -mixamoPlan &lt;path to MIXAMO_HUMANOID_PLAN.json&gt; [-mixamoApply]
    /// Default is DRY RUN (reports what would change, writes nothing);
    /// -mixamoApply performs the importer change. Each planned clip:
    /// ModelImporter.animationType = Humanoid, avatarSetup =
    /// CreateFromThisModel, then reimport and verify the avatar
    /// isHuman and every clip is humanoid (clipsFit). Missing files are
    /// reported by name and fail the run — a partial conversion never
    /// reports success. Raw FBX stays out of git (in_game_only);
    /// this script only touches .meta importer settings in the project.
    /// Proof: proof-blocked-runner until CI/batchmode runs it green
    /// (110 clips isHuman, retarget clipsFit=True).
    /// </summary>
    public static class MixamoHumanoidBatch
    {
        [Serializable] class Plan { public int count; public Clip[] clips; }
        [Serializable] class Clip { public string name; public string projectPath; public string guid; }

        public static void Run()
        {
            string planPath = ArgValue("-mixamoPlan");
            bool apply = HasArg("-mixamoApply");
            if (string.IsNullOrEmpty(planPath) || !File.Exists(planPath))
            {
                Debug.LogError("[AN-01] -mixamoPlan <MIXAMO_HUMANOID_PLAN.json> required and must exist");
                EditorApplication.Exit(2);
                return;
            }
            var plan = JsonUtility.FromJson<Plan>(File.ReadAllText(planPath));
            if (plan?.clips == null || plan.clips.Length != plan.count)
            {
                Debug.LogError("[AN-01] plan parse failed or count mismatch");
                EditorApplication.Exit(2);
                return;
            }
            int missing = 0, changed = 0, alreadyHumanoid = 0, notHuman = 0;
            foreach (var clip in plan.clips)
            {
                var importer = AssetImporter.GetAtPath(clip.projectPath) as ModelImporter;
                if (importer == null)
                {
                    missing++;
                    Debug.LogError($"[AN-01] MISSING {clip.name} at {clip.projectPath} (rail the clip files first)");
                    continue;
                }
                if (importer.animationType == ModelImporterAnimationType.Human)
                {
                    alreadyHumanoid++;
                }
                else if (apply)
                {
                    importer.animationType = ModelImporterAnimationType.Human;
                    importer.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
                    importer.SaveAndReimport();
                    changed++;
                }
                else
                {
                    changed++; // would change (dry run)
                    Debug.Log($"[AN-01] DRY-RUN would convert {clip.name}: {importer.animationType} -> Humanoid");
                }
                if (apply)
                {
                    var avatar = AssetDatabase.LoadAssetAtPath<Avatar>(clip.projectPath);
                    bool clipsFit = avatar != null && avatar.isHuman && avatar.isValid;
                    if (!clipsFit)
                    {
                        notHuman++;
                        Debug.LogError($"[AN-01] NOT-HUMAN {clip.name}: avatar isHuman/clipsFit failed");
                    }
                }
            }
            Debug.Log($"[AN-01] {(apply ? "APPLY" : "DRY-RUN")} plan={plan.count} " +
                      $"changed={changed} alreadyHumanoid={alreadyHumanoid} " +
                      $"missing={missing} notHuman={notHuman}");
            bool ok = missing == 0 && notHuman == 0 &&
                      changed + alreadyHumanoid == plan.count;
            EditorApplication.Exit(ok ? 0 : 1);
        }

        static string ArgValue(string name)
        {
            var args = Environment.GetCommandLineArgs();
            for (int i = 0; i + 1 < args.Length; i++)
                if (args[i] == name) return args[i + 1];
            return null;
        }

        static bool HasArg(string name) =>
            new List<string>(Environment.GetCommandLineArgs()).Contains(name);
    }
}
