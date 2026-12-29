// workflow と composite action で、`uses` のほかにイメージの参照を書ける場所の読み方。
import { workflowShape } from "../lib/workflow-places.js";
import { keysOf, namesOf, referenceIn, refusedWith, type YamlLeaf } from "../lib/yaml-shapes.js";
import type { YamlQuery } from "../lib/yaml-values.js";

/** `container` と `services` の `image` に書く参照の、書き方の名前。 */
export const JOB_IMAGE_NOTATION = "job image";

/** `container` に直に書く参照の、書き方の名前。 */
export const CONTAINER_NOTATION = "container";

/** action の `runs.image` に書く参照の、書き方の名前。 */
export const ACTION_IMAGE_NOTATION = "action image";

/** workflow と action で、値がイメージを指すときの接頭辞。 */
export const DOCKER_SCHEME = "docker://";

const SERVICES_ADVICE =
  "services は、<名前>: の下に image: <image>:<tag> を 1 行で書いてください。式と、イメージを直に書く形は使えません";

const ACTION_IMAGE_ADVICE =
  "runs の image は、runs: の下に image: docker://<image>:<tag> を 1 行で書いてください。Dockerfile のパスは使えません";

const CONTAINER = { env: null, image: referenceIn(JOB_IMAGE_NOTATION) } as const;

const refusedService = refusedWith(SERVICES_ADVICE);

/** action の `runs.image` を読む。イメージでなければ Dockerfile のパスで、検査の場所の中には置けない。 */
const actionImageLeaf: YamlLeaf = ({ value }) =>
  value?.startsWith(DOCKER_SCHEME)
    ? { kind: "reference", notation: ACTION_IMAGE_NOTATION }
    : { kind: "refused", advice: ACTION_IMAGE_ADVICE };

/** `uses` のほかの、イメージの参照を集める場所。 */
export const WORKFLOW_IMAGE_QUERY: YamlQuery = {
  key: "image",
  isExtension: () => false,
  root: workflowShape({
    actionImage: actionImageLeaf,
    container: keysOf(CONTAINER, referenceIn(CONTAINER_NOTATION)),
    services: namesOf(keysOf(CONTAINER, refusedService), refusedService),
    uses: null,
  }),
};
