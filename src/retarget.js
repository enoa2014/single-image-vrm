// 把 Quaternius 通用动作库（Rigify 骨骼，T-pose 绑定，面朝 +Z）的动作转到 VRM 角色上。
// 做法同 three-vrm 官方的 Mixamo 示例：把每根骨骼"相对 T-pose 的旋转差"换到世界方向，
// 再写到 VRM 的标准化骨骼（normalized humanoid，T-pose 下旋转全为单位）上。
import * as THREE from 'three';

const SIDES = { L: 'left', R: 'right' };
const RAW = {
  hips: 'DEF-hips', spine: 'DEF-spine.001', chest: 'DEF-spine.002', upperChest: 'DEF-spine.003',
  neck: 'DEF-neck', head: 'DEF-head',
};
for (const [s, side] of Object.entries(SIDES)) {
  Object.assign(RAW, {
    [`${side}Shoulder`]: `DEF-shoulder.${s}`, [`${side}UpperArm`]: `DEF-upper_arm.${s}`,
    [`${side}LowerArm`]: `DEF-forearm.${s}`, [`${side}Hand`]: `DEF-hand.${s}`,
    [`${side}UpperLeg`]: `DEF-thigh.${s}`, [`${side}LowerLeg`]: `DEF-shin.${s}`,
    [`${side}Foot`]: `DEF-foot.${s}`, [`${side}Toes`]: `DEF-toe.${s}`,
    [`${side}ThumbMetacarpal`]: `DEF-thumb.01.${s}`, [`${side}ThumbProximal`]: `DEF-thumb.02.${s}`, [`${side}ThumbDistal`]: `DEF-thumb.03.${s}`,
  });
  for (const [src, dst] of [['index', 'Index'], ['middle', 'Middle'], ['ring', 'Ring'], ['pinky', 'Little']]) {
    RAW[`${side}${dst}Proximal`] = `DEF-f_${src}.01.${s}`;
    RAW[`${side}${dst}Intermediate`] = `DEF-f_${src}.02.${s}`;
    RAW[`${side}${dst}Distal`] = `DEF-f_${src}.03.${s}`;
  }
}
// GLTFLoader 会把节点名里的 "." 等字符去掉，动画轨道名也一样
const SRC_TO_VRM = Object.fromEntries(
  Object.entries(RAW).map(([vrmBone, src]) => [THREE.PropertyBinding.sanitizeNodeName(src), vrmBone]),
);

/**
 * @param {THREE.AnimationClip} clip  源动作
 * @param {THREE.Object3D} srcRoot    源 glTF 场景（保持绑定姿势，不要播放动画）
 * @param {import('@pixiv/three-vrm').VRM} vrm
 */
export function retargetClip(clip, srcRoot, vrm) {
  srcRoot.updateMatrixWorld(true);
  const srcHips = srcRoot.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(RAW.hips));
  const srcHipsY = srcHips.getWorldPosition(new THREE.Vector3()).y;
  const vrmHipsY = vrm.humanoid.normalizedRestPose.hips.position[1];
  const scale = vrmHipsY / srcHipsY;

  const restInv = new THREE.Quaternion(), parentRest = new THREE.Quaternion();
  const q = new THREE.Quaternion(), v = new THREE.Vector3();
  const tracks = [];
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    const nodeName = track.name.slice(0, dot), prop = track.name.slice(dot + 1);
    const boneName = SRC_TO_VRM[nodeName];
    if (!boneName) continue;
    const vrmNode = vrm.humanoid.getNormalizedBoneNode(boneName);
    const srcNode = srcRoot.getObjectByName(nodeName);
    if (!vrmNode || !srcNode) continue;

    srcNode.getWorldQuaternion(restInv).invert();
    srcNode.parent.getWorldQuaternion(parentRest);

    if (prop === 'quaternion') {
      const values = track.values.slice();
      for (let i = 0; i < values.length; i += 4) {
        q.fromArray(values, i).premultiply(parentRest).multiply(restInv).toArray(values, i);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${vrmNode.name}.quaternion`, track.times, values));
    } else if (prop === 'position' && boneName === 'hips') {
      const values = track.values.slice();
      const parentMat = srcNode.parent.matrixWorld;
      for (let i = 0; i < values.length; i += 3) {
        v.fromArray(values, i).applyMatrix4(parentMat).multiplyScalar(scale).toArray(values, i);
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${vrmNode.name}.position`, track.times, values));
    }
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

/** 角色和动作库人体的大小比例（按髋高）。 */
export function sizeRatio(srcRoot, vrm) {
  srcRoot.updateMatrixWorld(true);
  const srcHips = srcRoot.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(RAW.hips));
  return vrm.humanoid.normalizedRestPose.hips.position[1] / srcHips.getWorldPosition(new THREE.Vector3()).y;
}
