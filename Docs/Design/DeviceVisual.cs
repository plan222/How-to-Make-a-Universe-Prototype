using UnityEngine;

/// <summary>
/// 장치 하나의 겉모습 상태를 셰이더로 넘긴다.
/// 상태는 SpriteRenderer.color(정점 색) 채널에 담는다 → 머티리얼을 공유하므로 100x100 격자에서도 배칭 유지.
///   r = Active, g = Selected, b = Progress, a = 투명도
/// </summary>
[RequireComponent(typeof(SpriteRenderer))]
public class DeviceVisual : MonoBehaviour
{
    [Range(0, 1)] public float active = 1f;     // 가동 여부 (재료 부족이면 0)
    [Range(0, 1)] public float selected = 0f;   // 선택/호버
    [Range(0, 1)] public float progress = 0f;   // 이번 제작의 진행도
    [Range(0, 1)] public float opacity = 1f;    // 배치 미리보기(고스트) 등에 사용

    [Tooltip("상태 변화를 부드럽게 보간하는 속도")]
    public float smoothing = 10f;

    SpriteRenderer sr;
    float shownActive, shownSelected;

    void Awake()
    {
        sr = GetComponent<SpriteRenderer>();
        shownActive = active;
        shownSelected = selected;
        Apply();
    }

    void Update()
    {
        float k = 1f - Mathf.Exp(-smoothing * Time.deltaTime);
        shownActive   = Mathf.Lerp(shownActive, active, k);
        shownSelected = Mathf.Lerp(shownSelected, selected, k);
        Apply();
    }

    void Apply()
    {
        // 진행도는 보간하지 않음 (제작 완료 시 1 → 0으로 바로 돌아가야 자연스러움)
        sr.color = new Color(shownActive, shownSelected, progress, opacity);
    }

#if UNITY_EDITOR
    void OnValidate()
    {
        if (sr == null) sr = GetComponent<SpriteRenderer>();
        shownActive = active;
        shownSelected = selected;
        Apply();
    }
#endif
}
