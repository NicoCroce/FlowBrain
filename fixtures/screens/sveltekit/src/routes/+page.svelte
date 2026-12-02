<script lang="ts">
  import { goto } from "$app/navigation";
  const ir = () => goto("/settings");
</script>

<button on:click={ir}>Settings</button>
